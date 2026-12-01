// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { IPayable } from "./reactive-lib-omni/interfaces/IPayable.sol";
import { AbstractCallback } from "./reactive-lib-omni/base/AbstractCallback.sol";

/**
 * @title ContagionShieldVault
 * @notice Destination vault on Unichain Sepolia (1301) guarded by Reactive Omni callbacks.
 * @dev Enforces real tiered withdrawal caps, dynamic exit fees, and full circuit breaking
 *      when OmniBreakerReactive detects an anomaly on Base Sepolia (84532).
 */
contract ContagionShieldVault is AbstractCallback {
    error CircuitBreakerActive();
    error InvalidTier(uint8 tier);
    error StaleReactionSequence(uint64 provided, uint64 current);
    error ZeroAmount();
    error InsufficientUserBalance(uint256 requested, uint256 available);
    error ExceedsAmberWithdrawCap(uint256 requested, uint256 maxAllowed);
    error EthTransferFailed();
    error ReentrancyBlocked();
    error UnauthorizedOwner(address caller);

    uint8 public constant TIER_GREEN = 0;
    uint8 public constant TIER_AMBER = 1;
    uint8 public constant TIER_RED = 2;

    uint256 public constant BPS_DENOM = 10_000;

    struct PostureRecord {
        uint64 reactionSeq;
        uint8 tier;
        uint256 maxWithdrawBps;
        uint256 exitFeeBps;
        uint256 deviationBps;
        int256 liquidityDeltaBps;
        uint64 originTimestamp;
        uint64 callbackTimestamp;
        uint64 latencySeconds;
    }

    address public immutable owner;
    address public feeTreasury;

    uint8 public currentTier = TIER_GREEN;
    uint256 public maxWithdrawBps = 10_000;
    uint256 public exitFeeBps = 10;
    bool public circuitBroken;

    uint64 public lastReactionSeq;
    uint64 public lastOriginTimestamp;
    uint64 public lastCallbackTimestamp;
    uint64 public lastLatencySeconds;
    uint256 public lastDeviationBps;
    int256 public lastLiquidityDeltaBps;

    uint256 public totalUserDeposits;
    uint256 public accumulatedFees;

    mapping(address => uint256) public balances;
    PostureRecord[] private _postureHistory;

    uint256 private _locked = 1;

    event Deposited(address indexed account, uint256 amount);
    event Withdrawn(address indexed account, uint256 grossAmount, uint256 feeAmount, uint256 netAmount);
    event PostureApplied(
        uint64 indexed reactionSeq,
        uint8 indexed tier,
        uint256 maxWithdrawBps,
        uint256 exitFeeBps,
        uint256 deviationBps,
        int256 liquidityDeltaBps,
        uint64 originTimestamp,
        uint64 callbackTimestamp,
        uint64 latencySeconds
    );

    modifier nonReentrant() {
        if (_locked != 1) revert ReentrancyBlocked();
        _locked = 2;
        _;
        _locked = 1;
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert UnauthorizedOwner(msg.sender);
        _;
    }

    constructor(
        IPayable callbackProxy_,
        address callbackSender_,
        address feeTreasury_
    ) payable AbstractCallback(callbackProxy_, callbackSender_) {
        owner = msg.sender;
        feeTreasury = feeTreasury_ == address(0) ? msg.sender : feeTreasury_;
    }

    function deposit() external payable nonReentrant {
        if (msg.value == 0) revert ZeroAmount();
        balances[msg.sender] += msg.value;
        totalUserDeposits += msg.value;
        emit Deposited(msg.sender, msg.value);
    }

    function withdraw(uint256 amount) external nonReentrant {
        if (circuitBroken || currentTier == TIER_RED) revert CircuitBreakerActive();
        if (amount == 0) revert ZeroAmount();

        uint256 bal = balances[msg.sender];
        if (amount > bal) revert InsufficientUserBalance(amount, bal);

        uint256 maxAllowed = (bal * maxWithdrawBps) / BPS_DENOM;
        if (amount > maxAllowed) revert ExceedsAmberWithdrawCap(amount, maxAllowed);

        uint256 fee = (amount * exitFeeBps) / BPS_DENOM;
        uint256 netAmount = amount - fee;

        balances[msg.sender] = bal - amount;
        totalUserDeposits -= amount;
        accumulatedFees += fee;

        (bool ok, ) = payable(msg.sender).call{ value: netAmount }("");
        if (!ok) revert EthTransferFailed();

        emit Withdrawn(msg.sender, amount, fee, netAmount);
    }

    /**
     * @notice Callback entrypoint authenticated twice: by the chain Callback Proxy (`onlyServiceProvider`)
     *         and by the injected reactive contract address (`onlyCallbackSender`).
     */
    function applyThreatPosture(
        address reactive_,
        uint8 tier_,
        uint256 deviationBps_,
        int256 liquidityDeltaBps_,
        uint64 originTimestamp_,
        uint64 reactionSeq_
    ) external onlyServiceProvider onlyCallbackSender(reactive_) {
        if (tier_ > TIER_RED) revert InvalidTier(tier_);
        if (reactionSeq_ <= lastReactionSeq) {
            revert StaleReactionSequence(reactionSeq_, lastReactionSeq);
        }

        uint256 nextMaxWithdrawBps;
        uint256 nextExitFeeBps;
        bool nextCircuitBroken;

        if (tier_ == TIER_GREEN) {
            nextMaxWithdrawBps = 10_000;
            nextExitFeeBps = 10;
            nextCircuitBroken = false;
        } else if (tier_ == TIER_AMBER) {
            nextMaxWithdrawBps = 2_000;
            nextExitFeeBps = 150;
            nextCircuitBroken = false;
        } else {
            nextMaxWithdrawBps = 0;
            nextExitFeeBps = 0;
            nextCircuitBroken = true;
        }

        uint64 cbTimestamp = uint64(block.timestamp);
        uint64 latency = cbTimestamp >= originTimestamp_ ? cbTimestamp - originTimestamp_ : 0;

        currentTier = tier_;
        maxWithdrawBps = nextMaxWithdrawBps;
        exitFeeBps = nextExitFeeBps;
        circuitBroken = nextCircuitBroken;
        lastReactionSeq = reactionSeq_;
        lastOriginTimestamp = originTimestamp_;
        lastCallbackTimestamp = cbTimestamp;
        lastLatencySeconds = latency;
        lastDeviationBps = deviationBps_;
        lastLiquidityDeltaBps = liquidityDeltaBps_;

        _postureHistory.push(
            PostureRecord({
                reactionSeq: reactionSeq_,
                tier: tier_,
                maxWithdrawBps: nextMaxWithdrawBps,
                exitFeeBps: nextExitFeeBps,
                deviationBps: deviationBps_,
                liquidityDeltaBps: liquidityDeltaBps_,
                originTimestamp: originTimestamp_,
                callbackTimestamp: cbTimestamp,
                latencySeconds: latency
            })
        );

        emit PostureApplied(
            reactionSeq_,
            tier_,
            nextMaxWithdrawBps,
            nextExitFeeBps,
            deviationBps_,
            liquidityDeltaBps_,
            originTimestamp_,
            cbTimestamp,
            latency
        );
    }

    function claimFees() external onlyOwner nonReentrant {
        uint256 amount = accumulatedFees;
        if (amount == 0) revert ZeroAmount();
        accumulatedFees = 0;
        (bool ok, ) = payable(feeTreasury).call{ value: amount }("");
        if (!ok) revert EthTransferFailed();
    }

    function coverDebt() external onlyOwner {
        _coverDebt();
    }

    function getHistoryCount() external view returns (uint256) {
        return _postureHistory.length;
    }

    function getHistoryEntry(uint256 index) external view returns (PostureRecord memory) {
        return _postureHistory[index];
    }
}
