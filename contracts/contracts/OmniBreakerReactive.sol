// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { ISystemContract } from "./reactive-lib-omni/interfaces/ISystemContract.sol";
import { IReactive } from "./reactive-lib-omni/interfaces/IReactive.sol";
import { AbstractReactive } from "./reactive-lib-omni/base/AbstractReactive.sol";

/**
 * @title OmniBreakerReactive
 * @notice Stateful Reactive Smart Contract deployed on Reactive Lasna (5318007) that monitors
 *         OmniPool events on Base Sepolia (84532), maintains a poison-resistant EWMA price baseline
 *         and timestamp-normalized velocity tracker, and dispatches cross-chain callbacks via
 *         SYSTEM.requestCallbackV_1_0 to ContagionShieldVault on Unichain Sepolia (1301).
 */
contract OmniBreakerReactive is AbstractReactive {
    error UnauthorizedOwner(address caller);
    error InvalidConfiguration();
    error UnexpectedLogSource(uint256 chainId, address contractAddr, uint256 topic0);

    uint8 public constant TIER_GREEN = 0;
    uint8 public constant TIER_AMBER = 1;
    uint8 public constant TIER_RED = 2;

    uint256 public constant BPS_DENOM = 10_000;
    uint256 public constant EWMA_ALPHA_BPS = 2_000; // 20% weight on latest non-RED spot sample

    bytes32 public constant POOL_STATE_UPDATED_TOPIC0 = keccak256(
        "PoolStateUpdated(uint64,uint256,uint256,uint256,int256,uint64)"
    );

    struct TransitionRecord {
        uint64 reactionSeq;
        uint8 fromTier;
        uint8 toTier;
        uint256 spotPriceE18;
        uint256 ewmaPriceE18;
        uint256 deviationBps;
        uint256 velocityBpsPerSec;
        int256 liquidityDeltaBps;
        uint64 originTimestamp;
    }

    address public immutable owner;

    uint256 public originChainId;
    address public originPool;
    uint256 public destChainId;
    address public destVault;
    uint64 public callbackGasLimit = 300_000;
    bool public subscribed;

    // Persistent stateful anomaly engine
    uint256 public ewmaPriceE18;
    uint64 public lastEventTimestamp;
    uint64 public lastEscalationAt;
    uint64 public cooldownSeconds = 30;
    uint8 public requiredHealthyStreak = 2;
    uint8 public healthyStreak;
    uint8 public currentTier;

    // Configurable circuit-breaker thresholds
    uint256 public amberDeviationBps = 300;      // 3.00% vs EWMA
    uint256 public redDeviationBps = 800;        // 8.00% vs EWMA
    uint256 public amberDrainBps = 1_000;        // -10.00% liquidity invariant drop
    uint256 public redDrainBps = 2_500;          // -25.00% liquidity invariant drop
    uint256 public redVelocityBpsPerSec = 400;   // 4.00% per second velocity spike

    uint64 public reactionSeq;
    uint64 public totalReactions;
    uint64 public totalCallbacks;

    TransitionRecord[] private _transitions;

    event SubscriptionConfigured(
        uint256 indexed originChainId,
        address indexed originPool,
        uint256 indexed destChainId,
        address destVault,
        uint64 callbackGasLimit
    );

    event ThreatEvaluated(
        uint64 indexed totalReactions,
        uint8 rawTier,
        uint8 activeTier,
        uint256 spotPriceE18,
        uint256 ewmaPriceE18,
        uint256 deviationBps,
        uint256 velocityBpsPerSec,
        int256 liquidityDeltaBps,
        uint64 originTimestamp
    );

    event CallbackDispatched(
        uint64 indexed reactionSeq,
        uint256 indexed destChainId,
        address indexed destVault,
        uint8 newTier,
        uint256 deviationBps,
        int256 liquidityDeltaBps
    );

    modifier onlyOwner() {
        if (msg.sender != owner) revert UnauthorizedOwner(msg.sender);
        _;
    }

    constructor() payable {
        owner = msg.sender;
    }

    /**
     * @notice Configures origin/destination targets and subscribes to PoolStateUpdated on SYSTEM.
     */
    function configureAndSubscribe(
        uint256 originChainId_,
        address originPool_,
        uint256 destChainId_,
        address destVault_,
        uint64 callbackGasLimit_
    ) external onlyOwner {
        if (
            originChainId_ == 0 ||
            destChainId_ == 0 ||
            originPool_ == address(0) ||
            destVault_ == address(0) ||
            callbackGasLimit_ < 100_000
        ) {
            revert InvalidConfiguration();
        }

        if (subscribed) {
            SYSTEM.unsubscribe(
                originChainId,
                originPool,
                uint256(POOL_STATE_UPDATED_TOPIC0),
                REACTIVE_IGNORE,
                REACTIVE_IGNORE,
                REACTIVE_IGNORE
            );
        }

        originChainId = originChainId_;
        originPool = originPool_;
        destChainId = destChainId_;
        destVault = destVault_;
        callbackGasLimit = callbackGasLimit_;
        subscribed = true;

        SYSTEM.subscribe(
            originChainId_,
            originPool_,
            uint256(POOL_STATE_UPDATED_TOPIC0),
            REACTIVE_IGNORE,
            REACTIVE_IGNORE,
            REACTIVE_IGNORE
        );

        emit SubscriptionConfigured(
            originChainId_,
            originPool_,
            destChainId_,
            destVault_,
            callbackGasLimit_
        );
    }

    function updatePolicyParams(
        uint64 cooldownSeconds_,
        uint8 requiredHealthyStreak_,
        uint256 amberDeviationBps_,
        uint256 redDeviationBps_,
        uint256 amberDrainBps_,
        uint256 redDrainBps_,
        uint256 redVelocityBpsPerSec_
    ) external onlyOwner {
        if (
            requiredHealthyStreak_ == 0 ||
            amberDeviationBps_ == 0 ||
            redDeviationBps_ <= amberDeviationBps_ ||
            amberDrainBps_ == 0 ||
            redDrainBps_ <= amberDrainBps_
        ) {
            revert InvalidConfiguration();
        }
        cooldownSeconds = cooldownSeconds_;
        requiredHealthyStreak = requiredHealthyStreak_;
        amberDeviationBps = amberDeviationBps_;
        redDeviationBps = redDeviationBps_;
        amberDrainBps = amberDrainBps_;
        redDrainBps = redDrainBps_;
        redVelocityBpsPerSec = redVelocityBpsPerSec_;
    }

    function coverDebt() external onlyOwner {
        _coverDebt();
    }

    struct EvalContext {
        uint256 spotPriceE18;
        int256 liquidityDeltaBps;
        uint64 emittedAt;
        uint256 deviationBps;
        uint256 velocityBpsPerSec;
        uint8 rawTier;
        uint8 prevTier;
        uint8 nextTier;
    }

    /// @inheritdoc IReactive
    function react(LogRecord calldata log_) external onlySystem {
        if (
            !subscribed ||
            log_.chainId != originChainId ||
            log_.contractAddress != originPool ||
            log_.topic0 != uint256(POOL_STATE_UPDATED_TOPIC0)
        ) {
            revert UnexpectedLogSource(log_.chainId, log_.contractAddress, log_.topic0);
        }

        EvalContext memory ctx;
        (, , ctx.spotPriceE18, ctx.liquidityDeltaBps, ctx.emittedAt) = abi.decode(
            log_.data,
            (uint256, uint256, uint256, int256, uint64)
        );

        uint256 activeEwma = ewmaPriceE18 == 0 ? ctx.spotPriceE18 : ewmaPriceE18;
        ctx.deviationBps = _computeDeviationBps(ctx.spotPriceE18, activeEwma);

        uint256 dtSec = 1;
        if (lastEventTimestamp > 0 && ctx.emittedAt > lastEventTimestamp) {
            dtSec = uint256(ctx.emittedAt - lastEventTimestamp);
        }
        ctx.velocityBpsPerSec = lastEventTimestamp == 0 ? 0 : ctx.deviationBps / dtSec;
        uint256 drainBps = ctx.liquidityDeltaBps < 0 ? uint256(-ctx.liquidityDeltaBps) : 0;

        ctx.rawTier = _classifyThreat(ctx.deviationBps, drainBps, ctx.velocityBpsPerSec);
        ctx.prevTier = currentTier;
        ctx.nextTier = _applyHysteresis(ctx.prevTier, ctx.rawTier, ctx.emittedAt);

        // Protect EWMA baseline from flash-crash poisoning while in RED posture.
        if (ctx.nextTier < TIER_RED) {
            if (ewmaPriceE18 == 0) {
                ewmaPriceE18 = ctx.spotPriceE18;
            } else {
                ewmaPriceE18 =
                    (ctx.spotPriceE18 * EWMA_ALPHA_BPS + ewmaPriceE18 * (BPS_DENOM - EWMA_ALPHA_BPS)) /
                    BPS_DENOM;
            }
        }

        lastEventTimestamp = ctx.emittedAt;
        totalReactions += 1;

        emit ThreatEvaluated(
            totalReactions,
            ctx.rawTier,
            ctx.nextTier,
            ctx.spotPriceE18,
            ewmaPriceE18,
            ctx.deviationBps,
            ctx.velocityBpsPerSec,
            ctx.liquidityDeltaBps,
            ctx.emittedAt
        );

        if (ctx.nextTier != ctx.prevTier) {
            _recordAndDispatchTransition(ctx);
        }
    }

    function _recordAndDispatchTransition(EvalContext memory ctx) internal {
        currentTier = ctx.nextTier;
        reactionSeq += 1;
        totalCallbacks += 1;

        _transitions.push(
            TransitionRecord({
                reactionSeq: reactionSeq,
                fromTier: ctx.prevTier,
                toTier: ctx.nextTier,
                spotPriceE18: ctx.spotPriceE18,
                ewmaPriceE18: ewmaPriceE18,
                deviationBps: ctx.deviationBps,
                velocityBpsPerSec: ctx.velocityBpsPerSec,
                liquidityDeltaBps: ctx.liquidityDeltaBps,
                originTimestamp: ctx.emittedAt
            })
        );

        bytes memory payload = abi.encodeWithSignature(
            "applyThreatPosture(address,uint8,uint256,int256,uint64,uint64)",
            address(0),
            ctx.nextTier,
            ctx.deviationBps,
            ctx.liquidityDeltaBps,
            ctx.emittedAt,
            reactionSeq
        );

        SYSTEM.requestCallbackV_1_0(
            ISystemContract.CallbackConfiguration_V_1_0({
                chainId: destChainId,
                recipient: destVault,
                gasLimit: callbackGasLimit,
                payload: payload
            })
        );

        emit CallbackDispatched(
            reactionSeq,
            destChainId,
            destVault,
            ctx.nextTier,
            ctx.deviationBps,
            ctx.liquidityDeltaBps
        );
    }

    function getTransitionCount() external view returns (uint256) {
        return _transitions.length;
    }

    function getTransition(uint256 index) external view returns (TransitionRecord memory) {
        return _transitions[index];
    }

    function _computeDeviationBps(uint256 spot, uint256 baseline) internal pure returns (uint256) {
        if (baseline == 0) return 0;
        uint256 diff = spot >= baseline ? spot - baseline : baseline - spot;
        return (diff * BPS_DENOM) / baseline;
    }

    function _classifyThreat(
        uint256 deviationBps,
        uint256 drainBps,
        uint256 velocityBpsPerSec
    ) internal view returns (uint8) {
        if (
            deviationBps >= redDeviationBps ||
            drainBps >= redDrainBps ||
            velocityBpsPerSec >= redVelocityBpsPerSec
        ) {
            return TIER_RED;
        }
        if (deviationBps >= amberDeviationBps || drainBps >= amberDrainBps) {
            return TIER_AMBER;
        }
        return TIER_GREEN;
    }

    function _applyHysteresis(uint8 prevTier, uint8 rawTier, uint64 emittedAt) internal returns (uint8) {
        if (rawTier > prevTier) {
            healthyStreak = 0;
            lastEscalationAt = emittedAt;
            return rawTier;
        }

        if (rawTier < prevTier) {
            if (rawTier == TIER_GREEN && emittedAt >= lastEscalationAt + cooldownSeconds) {
                healthyStreak += 1;
                if (healthyStreak >= requiredHealthyStreak) {
                    healthyStreak = 0;
                    uint8 stepped = prevTier - 1;
                    if (stepped > TIER_GREEN) {
                        lastEscalationAt = emittedAt;
                    }
                    return stepped;
                }
            } else if (rawTier > TIER_GREEN) {
                healthyStreak = 0;
            }
            return prevTier;
        }

        if (prevTier > TIER_GREEN) {
            healthyStreak = 0;
        }
        return prevTier;
    }
}
