// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { IPayable } from "../reactive-lib-omni/interfaces/IPayable.sol";

/**
 * @title CallbackProxyHarness
 * @notice Test & local-EVM harness emulating Reactive Network's destination Callback Proxy.
 *         Overwrites the first 32-byte address slot in calldata payload with the authentic
 *         reactive contract address before forwarding to the target AbstractCallback contract.
 */
contract CallbackProxyHarness is IPayable {
    error PayloadTooShort();
    error CallbackExecutionFailed(bytes returnData);

    mapping(address => uint256) public debts;

    event CallbackRelayed(address indexed reactiveContract, address indexed recipient, uint64 gasLimit);

    receive() external payable {}

    function debt(address contract_) external view override returns (uint256) {
        return debts[contract_];
    }

    function setDebt(address contract_, uint256 amount_) external {
        debts[contract_] = amount_;
    }

    function relayCallback(
        address reactiveContract,
        address recipient,
        uint64 gasLimit,
        bytes memory payload
    ) external {
        if (payload.length < 36) revert PayloadTooShort();

        // Reactive Network overwrites the first argument (bytes 4..35) with the calling reactive contract.
        bytes memory patched = new bytes(payload.length);
        for (uint256 i = 0; i < payload.length; i++) {
            patched[i] = payload[i];
        }
        bytes32 paddedSender = bytes32(uint256(uint160(reactiveContract)));
        for (uint256 j = 0; j < 32; j++) {
            patched[4 + j] = paddedSender[j];
        }

        (bool ok, bytes memory ret) = recipient.call{ gas: gasLimit }(patched);
        if (!ok) revert CallbackExecutionFailed(ret);

        emit CallbackRelayed(reactiveContract, recipient, gasLimit);
    }
}
