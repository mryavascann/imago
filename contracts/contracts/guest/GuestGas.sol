// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

/// @title GuestGas
/// @notice Holds Sepolia ETH and gives a new guest player enough gas for a few first games, with every limit
///         on-chain: only `dripper` (a server key holding almost nothing) may drip; one drip per address, only to a
///         fresh address (no ETH yet); at most DAILY_CAP drips per UTC day; the amount follows the base fee
///         (GAMES_GAS x base fee, clamped to [MIN_DRIP, MAX_DRIP]) and nothing is given while one first game would
///         cost more than MAX_DRIP. Anyone can fund it. No owner, no withdrawal, no upgrade: ETH only leaves
///         through drips.
contract GuestGas {
    /// @notice Three first games (~75 M gas each) with 2x headroom.
    uint256 public constant GAMES_GAS = 450_000_000;
    uint256 public constant ONE_GAME_GAS = 150_000_000;
    uint256 public constant MIN_DRIP = 0.0003 ether;
    uint256 public constant MAX_DRIP = 0.005 ether;
    /// @notice Drips per UTC day.
    uint256 public constant DAILY_CAP = 150;

    /// @notice Reasons a drip is refused (the first that applies); 0 = ok.
    uint8 public constant OK = 0;
    uint8 public constant GAS_PRICE_TOO_HIGH = 1;
    uint8 public constant DAILY_CAP_REACHED = 2;
    uint8 public constant UNDERFUNDED = 3;
    uint8 public constant ALREADY_GIVEN = 4;
    uint8 public constant NOT_FRESH = 5;

    /// @notice The only caller of `drip`.
    address public immutable dripper;
    mapping(address => bool) public given;
    /// @notice Drips per day index (block.timestamp / 1 days).
    mapping(uint256 => uint256) public dripsOn;

    event Dripped(address indexed to, uint256 amount);

    error NotDripper();
    error GasPriceTooHigh(uint256 baseFee);
    error DailyCapReached(uint256 day);
    error Underfunded(uint256 balance, uint256 amount);
    error AlreadyGiven(address to);
    error NotFresh(address to);
    error SendFailed(address to);
    error ZeroDripper();

    constructor(address dripper_) {
        if (dripper_ == address(0)) revert ZeroDripper();
        dripper = dripper_;
    }

    /// @notice Anyone can fund it.
    receive() external payable {}

    /// @notice The drip amount at the current base fee, and the first reason (1, 2 or 3) no drip is possible now.
    function quote() public view returns (uint256 amount, uint8 reason) {
        amount = GAMES_GAS * block.basefee;
        if (amount < MIN_DRIP) amount = MIN_DRIP;
        if (amount > MAX_DRIP) amount = MAX_DRIP;
        if (ONE_GAME_GAS * block.basefee > MAX_DRIP) return (amount, GAS_PRICE_TOO_HIGH);
        if (dripsOn[block.timestamp / 1 days] >= DAILY_CAP) return (amount, DAILY_CAP_REACHED);
        if (address(this).balance < amount) return (amount, UNDERFUNDED);
        return (amount, OK);
    }

    /// @notice Whether `to` would get a drip now, the first reason it would not (see the constants), and the amount.
    function canDrip(address to) public view returns (bool ok, uint8 reason, uint256 amount) {
        (amount, reason) = quote();
        if (reason == OK && given[to]) reason = ALREADY_GIVEN;
        if (reason == OK && to.balance != 0) reason = NOT_FRESH;
        ok = reason == OK;
    }

    /// @notice Sends the drip to `to`. Only `dripper`; reverts with the reason's error when a limit applies.
    function drip(address payable to) external {
        if (msg.sender != dripper) revert NotDripper();
        (bool ok, uint8 reason, uint256 amount) = canDrip(to);
        if (!ok) {
            if (reason == GAS_PRICE_TOO_HIGH) revert GasPriceTooHigh(block.basefee);
            if (reason == DAILY_CAP_REACHED) revert DailyCapReached(block.timestamp / 1 days);
            if (reason == UNDERFUNDED) revert Underfunded(address(this).balance, amount);
            if (reason == ALREADY_GIVEN) revert AlreadyGiven(to);
            revert NotFresh(to);
        }
        given[to] = true;
        dripsOn[block.timestamp / 1 days] += 1;
        emit Dripped(to, amount);
        (bool sent, ) = to.call{ value: amount }("");
        if (!sent) revert SendFailed(to);
    }
}
