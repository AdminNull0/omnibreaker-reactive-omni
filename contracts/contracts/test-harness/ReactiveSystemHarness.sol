// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { ISystemContract } from "../reactive-lib-omni/interfaces/ISystemContract.sol";

/**
 * @title ReactiveSystemHarness
 * @notice Test & local-EVM harness placed at 0x8888888888888888888888888888888888888888
 *         via hardhat_setCode to emulate Reactive Omni's SYSTEM contract in isolated tests.
 */
contract ReactiveSystemHarness is ISystemContract {
    struct Subscription {
        address subscriber;
        uint256 chainId;
        address targetContract;
        uint256 topic0;
        uint256 topic1;
        uint256 topic2;
        uint256 topic3;
        bool active;
    }

    Subscription[] public subscriptions;
    CallbackConfiguration_V_1_0[] private _callbacks;
    mapping(address => uint256) public debts;

    event Subscribed(
        address indexed subscriber,
        uint256 indexed chainId,
        address indexed targetContract,
        uint256 topic0
    );

    event Unsubscribed(
        address indexed subscriber,
        uint256 indexed chainId,
        address indexed targetContract,
        uint256 topic0
    );

    event CallbackRequested(
        address indexed reactiveContract,
        uint256 indexed chainId,
        address indexed recipient,
        uint64 gasLimit,
        bytes payload
    );

    receive() external payable {}

    function debt(address contract_) external view override returns (uint256) {
        return debts[contract_];
    }

    function setDebt(address contract_, uint256 amount_) external {
        debts[contract_] = amount_;
    }

    function subscribe(
        uint256 chainId_,
        address contract_,
        uint256 topic0_,
        uint256 topic1_,
        uint256 topic2_,
        uint256 topic3_
    ) external override {
        subscriptions.push(
            Subscription({
                subscriber: msg.sender,
                chainId: chainId_,
                targetContract: contract_,
                topic0: topic0_,
                topic1: topic1_,
                topic2: topic2_,
                topic3: topic3_,
                active: true
            })
        );
        emit Subscribed(msg.sender, chainId_, contract_, topic0_);
    }

    function unsubscribe(
        uint256 chainId_,
        address contract_,
        uint256 topic0_,
        uint256 topic1_,
        uint256 topic2_,
        uint256 topic3_
    ) external override {
        for (uint256 i = 0; i < subscriptions.length; i++) {
            Subscription storage s = subscriptions[i];
            if (
                s.active &&
                s.subscriber == msg.sender &&
                s.chainId == chainId_ &&
                s.targetContract == contract_ &&
                s.topic0 == topic0_ &&
                s.topic1 == topic1_ &&
                s.topic2 == topic2_ &&
                s.topic3 == topic3_
            ) {
                s.active = false;
            }
        }
        emit Unsubscribed(msg.sender, chainId_, contract_, topic0_);
    }

    function requestCallback(CallbackVersion version_, bytes memory config_) external override {
        if (version_ == CallbackVersion.V_1_0) {
            CallbackConfiguration_V_1_0 memory cfg = abi.decode(
                config_,
                (CallbackConfiguration_V_1_0)
            );
            _recordCallback(msg.sender, cfg);
        }
    }

    function requestCallbackV_1_0(CallbackConfiguration_V_1_0 memory config_) external override {
        _recordCallback(msg.sender, config_);
    }

    function _recordCallback(address reactiveContract, CallbackConfiguration_V_1_0 memory cfg) internal {
        _callbacks.push(cfg);
        emit CallbackRequested(
            reactiveContract,
            cfg.chainId,
            cfg.recipient,
            cfg.gasLimit,
            cfg.payload
        );
    }

    function getSubscriptionCount() external view returns (uint256) {
        return subscriptions.length;
    }

    function getCallbackCount() external view returns (uint256) {
        return _callbacks.length;
    }

    function getCallback(uint256 index) external view returns (CallbackConfiguration_V_1_0 memory) {
        return _callbacks[index];
    }
}
