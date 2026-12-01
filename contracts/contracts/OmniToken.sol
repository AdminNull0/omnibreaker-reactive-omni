// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

/**
 * @title OmniToken
 * @notice Minimal ERC-20 token used by OmniPool on testnet for genuine constant-product swaps.
 *         Includes a capped public testnet faucet (`claimFaucet`) so judges and reviewers can
 *         mint test tokens and execute live swaps from any connected wallet.
 */
contract OmniToken {
    error InsufficientBalance(address account, uint256 needed, uint256 available);
    error InsufficientAllowance(address spender, uint256 needed, uint256 available);
    error Unauthorized(address caller);
    error ZeroAddress();
    error ZeroAmount();
    error FaucetCapExceeded(uint256 requested, uint256 maxAllowed);

    string public name;
    string public symbol;
    uint8 public constant decimals = 18;
    uint256 public totalSupply;
    address public immutable owner;
    uint256 public immutable maxFaucetMint;

    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);
    event FaucetClaimed(address indexed recipient, uint256 amount);

    constructor(
        string memory name_,
        string memory symbol_,
        uint256 initialSupply_,
        uint256 maxFaucetMint_
    ) {
        name = name_;
        symbol = symbol_;
        owner = msg.sender;
        maxFaucetMint = maxFaucetMint_;
        if (initialSupply_ > 0) {
            _mint(msg.sender, initialSupply_);
        }
    }

    function mint(address to, uint256 amount) external {
        if (msg.sender != owner) revert Unauthorized(msg.sender);
        _mint(to, amount);
    }

    function claimFaucet(uint256 amount) external {
        if (amount == 0) revert ZeroAmount();
        if (maxFaucetMint == 0 || amount > maxFaucetMint) {
            revert FaucetCapExceeded(amount, maxFaucetMint);
        }
        _mint(msg.sender, amount);
        emit FaucetClaimed(msg.sender, amount);
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        if (spender == address(0)) revert ZeroAddress();
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        _transfer(msg.sender, to, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        if (allowed != type(uint256).max) {
            if (allowed < amount) revert InsufficientAllowance(msg.sender, amount, allowed);
            unchecked {
                allowance[from][msg.sender] = allowed - amount;
            }
        }
        _transfer(from, to, amount);
        return true;
    }

    function _mint(address to, uint256 amount) internal {
        if (to == address(0)) revert ZeroAddress();
        totalSupply += amount;
        balanceOf[to] += amount;
        emit Transfer(address(0), to, amount);
    }

    function _transfer(address from, address to, uint256 amount) internal {
        if (to == address(0)) revert ZeroAddress();
        uint256 bal = balanceOf[from];
        if (bal < amount) revert InsufficientBalance(from, amount, bal);
        unchecked {
            balanceOf[from] = bal - amount;
            balanceOf[to] += amount;
        }
        emit Transfer(from, to, amount);
    }
}
