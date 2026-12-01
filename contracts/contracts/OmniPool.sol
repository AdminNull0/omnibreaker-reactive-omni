// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

interface IERC20Minimal {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

/**
 * @title OmniPool
 * @notice Constant-product x*y=k AMM pool deployed on the origin chain (Base Sepolia).
 * @dev Emits PoolStateUpdated with block.timestamp (never block-number intervals) on every
 *      liquidity seed, swap, or liquidity withdrawal so Reactive Omni contracts can compute
 *      EWMA price deviation, velocity, and liquidity drain across ~200ms blocks.
 */
contract OmniPool {
    error ZeroAmount();
    error InvalidBps(uint256 bps);
    error InsufficientLiquidity();
    error SlippageExceeded(uint256 actualOut, uint256 minOut);
    error InsufficientLpBalance(uint256 requested, uint256 available);
    error TokenTransferFailed();
    error ReentrancyBlocked();

    IERC20Minimal public immutable tokenA;
    IERC20Minimal public immutable tokenB;

    uint256 public reserveA;
    uint256 public reserveB;
    uint256 public totalLpShares;
    uint64 public sequence;

    mapping(address => uint256) public lpShares;

    uint256 private _locked = 1;

    event PoolStateUpdated(
        uint64 indexed sequence,
        uint256 reserveA,
        uint256 reserveB,
        uint256 spotPriceE18,
        int256 liquidityDeltaBps,
        uint64 emittedAt
    );

    event LiquiditySeeded(address indexed provider, uint256 amountA, uint256 amountB, uint256 sharesMinted);
    event LiquidityRemoved(address indexed provider, uint256 bps, uint256 amountA, uint256 amountB);
    event Swapped(address indexed trader, bool aForB, uint256 amountIn, uint256 amountOut);

    modifier nonReentrant() {
        if (_locked != 1) revert ReentrancyBlocked();
        _locked = 2;
        _;
        _locked = 1;
    }

    constructor(address tokenA_, address tokenB_) {
        tokenA = IERC20Minimal(tokenA_);
        tokenB = IERC20Minimal(tokenB_);
    }

    function seedLiquidity(uint256 amountA, uint256 amountB) external nonReentrant returns (uint256 mintedShares) {
        if (amountA == 0 || amountB == 0) revert ZeroAmount();

        uint256 prevInvariant = _sqrt(reserveA * reserveB);

        if (!tokenA.transferFrom(msg.sender, address(this), amountA)) revert TokenTransferFailed();
        if (!tokenB.transferFrom(msg.sender, address(this), amountB)) revert TokenTransferFailed();

        uint256 newReserveA = reserveA + amountA;
        uint256 newReserveB = reserveB + amountB;
        uint256 newInvariant = _sqrt(newReserveA * newReserveB);

        if (totalLpShares == 0) {
            mintedShares = newInvariant;
        } else {
            uint256 shareA = (amountA * totalLpShares) / reserveA;
            uint256 shareB = (amountB * totalLpShares) / reserveB;
            mintedShares = shareA < shareB ? shareA : shareB;
        }
        if (mintedShares == 0) revert ZeroAmount();

        reserveA = newReserveA;
        reserveB = newReserveB;
        totalLpShares += mintedShares;
        lpShares[msg.sender] += mintedShares;

        emit LiquiditySeeded(msg.sender, amountA, amountB, mintedShares);
        _emitState(prevInvariant, newInvariant);
    }

    function swapAForB(uint256 amountAIn, uint256 minAmountBOut) external nonReentrant returns (uint256 amountBOut) {
        if (amountAIn == 0) revert ZeroAmount();
        if (reserveA == 0 || reserveB == 0) revert InsufficientLiquidity();

        uint256 prevInvariant = _sqrt(reserveA * reserveB);
        if (!tokenA.transferFrom(msg.sender, address(this), amountAIn)) revert TokenTransferFailed();

        uint256 amountInWithFee = amountAIn * 997;
        amountBOut = (amountInWithFee * reserveB) / (reserveA * 1000 + amountInWithFee);
        if (amountBOut == 0 || amountBOut >= reserveB) revert InsufficientLiquidity();
        if (amountBOut < minAmountBOut) revert SlippageExceeded(amountBOut, minAmountBOut);

        reserveA += amountAIn;
        reserveB -= amountBOut;

        if (!tokenB.transfer(msg.sender, amountBOut)) revert TokenTransferFailed();

        uint256 newInvariant = _sqrt(reserveA * reserveB);
        emit Swapped(msg.sender, true, amountAIn, amountBOut);
        _emitState(prevInvariant, newInvariant);
    }

    function swapBForA(uint256 amountBIn, uint256 minAmountAOut) external nonReentrant returns (uint256 amountAOut) {
        if (amountBIn == 0) revert ZeroAmount();
        if (reserveA == 0 || reserveB == 0) revert InsufficientLiquidity();

        uint256 prevInvariant = _sqrt(reserveA * reserveB);
        if (!tokenB.transferFrom(msg.sender, address(this), amountBIn)) revert TokenTransferFailed();

        uint256 amountInWithFee = amountBIn * 997;
        amountAOut = (amountInWithFee * reserveA) / (reserveB * 1000 + amountInWithFee);
        if (amountAOut == 0 || amountAOut >= reserveA) revert InsufficientLiquidity();
        if (amountAOut < minAmountAOut) revert SlippageExceeded(amountAOut, minAmountAOut);

        reserveB += amountBIn;
        reserveA -= amountAOut;

        if (!tokenA.transfer(msg.sender, amountAOut)) revert TokenTransferFailed();

        uint256 newInvariant = _sqrt(reserveA * reserveB);
        emit Swapped(msg.sender, false, amountBIn, amountAOut);
        _emitState(prevInvariant, newInvariant);
    }

    /**
     * @notice Withdraws a percentage of caller's LP shares, emitting a negative liquidityDeltaBps.
     */
    function removeLiquidity(uint256 shareBps) external nonReentrant returns (uint256 amountA, uint256 amountB) {
        if (shareBps == 0 || shareBps > 10_000) revert InvalidBps(shareBps);
        uint256 userShares = lpShares[msg.sender];
        uint256 burnShares = (userShares * shareBps) / 10_000;
        if (burnShares == 0) revert InsufficientLpBalance(1, userShares);

        uint256 prevInvariant = _sqrt(reserveA * reserveB);

        amountA = (reserveA * burnShares) / totalLpShares;
        amountB = (reserveB * burnShares) / totalLpShares;
        if (amountA == 0 || amountB == 0) revert InsufficientLiquidity();

        lpShares[msg.sender] = userShares - burnShares;
        totalLpShares -= burnShares;
        reserveA -= amountA;
        reserveB -= amountB;

        if (!tokenA.transfer(msg.sender, amountA)) revert TokenTransferFailed();
        if (!tokenB.transfer(msg.sender, amountB)) revert TokenTransferFailed();

        uint256 newInvariant = _sqrt(reserveA * reserveB);
        emit LiquidityRemoved(msg.sender, shareBps, amountA, amountB);
        _emitState(prevInvariant, newInvariant);
    }

    function currentSpotPriceE18() public view returns (uint256) {
        if (reserveA == 0) return 0;
        return (reserveB * 1e18) / reserveA;
    }

    function _emitState(uint256 prevInvariant, uint256 newInvariant) internal {
        sequence += 1;
        int256 deltaBps = 0;
        if (prevInvariant > 0) {
            deltaBps = ((int256(newInvariant) - int256(prevInvariant)) * 10_000) / int256(prevInvariant);
        }
        emit PoolStateUpdated(
            sequence,
            reserveA,
            reserveB,
            currentSpotPriceE18(),
            deltaBps,
            uint64(block.timestamp)
        );
    }

    function _sqrt(uint256 x) internal pure returns (uint256 y) {
        if (x == 0) return 0;
        uint256 z = (x + 1) / 2;
        y = x;
        while (z < y) {
            y = z;
            z = (x / z + z) / 2;
        }
    }
}
