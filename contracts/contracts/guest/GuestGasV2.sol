// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

/// @title GuestGasV2
/// @notice Holds Sepolia ETH and keeps a guest player's gas topped up, with every limit on-chain:
///         - only `dripper` (a server key holding almost nothing) may drip;
///         - the amount follows the base fee: GAMES_GAS x base fee, clamped to [MIN_DRIP, MAX_DRIP]; nothing is
///           given while one first game would cost more than MAX_DRIP;
///         - an address gets a drip only while it is LOW (balance x 4 < amount), and the drip tops it UP TO the
///           amount (sends amount - balance): it never holds more than one full drip from here;
///         - at most MAX_DRIPS_PER_ADDRESS drips per address, and DAILY_CAP drips per UTC day (top-ups count).
///         Anyone can fund it. No owner, no withdrawal, no upgrade: ETH only leaves through drips.
contract GuestGasV2 {
    /// @notice Three first games (~75 M gas each) with 2x headroom.
    uint256 public constant GAMES_GAS = 450_000_000;
    uint256 public constant ONE_GAME_GAS = 150_000_000;
    uint256 public constant MIN_DRIP = 0.0003 ether;
    uint256 public constant MAX_DRIP = 0.005 ether;
    uint256 public constant MAX_DRIPS_PER_ADDRESS = 4;
    /// @notice Drips per UTC day (top-ups included).
    uint256 public constant DAILY_CAP = 300;

    /// @notice Reasons a drip is refused (the first that applies, in this order); 0 = ok.
    uint8 public constant OK = 0;
    uint8 public constant GAS_PRICE_TOO_HIGH = 1;
    uint8 public constant DAILY_CAP_REACHED = 2;
    uint8 public constant UNDERFUNDED = 3;
    uint8 public constant DRIPS_USED = 4;
    uint8 public constant NOT_LOW = 5;

    /// @notice The only caller of `drip`.
    address public immutable dripper;
    /// @notice Drips received per address.
    mapping(address => uint256) public drips;
    /// @notice Drips per day index (block.timestamp / 1 days).
    mapping(uint256 => uint256) public dripsOn;

    event Dripped(address indexed to, uint256 sent, uint256 count);

    error NotDripper();
    error GasPriceTooHigh(uint256 baseFee);
    error DailyCapReached(uint256 day);
    error Underfunded(uint256 balance, uint256 send);
    error DripsUsed(address to);
    error NotLow(address to, uint256 balance);
    error SendFailed(address to);
    error ZeroDripper();

    constructor(address dripper_) {
        if (dripper_ == address(0)) revert ZeroDripper();
        dripper = dripper_;
    }

    /// @notice Anyone can fund it.
    receive() external payable {}

    /// @notice A full drip at the current base fee, and the first reason (1, 2 or 3) a full drip is not possible now.
    function quote() public view returns (uint256 amount, uint8 reason) {
        (amount, reason) = _base();
        if (reason == OK && address(this).balance < amount) reason = UNDERFUNDED;
    }

    /// @notice Whether `to` would get a drip now, the first reason it would not (see the constants), and what would
    ///         be sent (amount - balance of `to`, 0 when it already holds a full amount).
    function canDrip(address to) public view returns (bool ok, uint8 reason, uint256 send) {
        uint256 amount;
        (amount, reason) = _base();
        uint256 held = to.balance;
        send = held < amount ? amount - held : 0;
        if (reason == OK && address(this).balance < send) reason = UNDERFUNDED;
        if (reason == OK && drips[to] >= MAX_DRIPS_PER_ADDRESS) reason = DRIPS_USED;
        if (reason == OK && held * 4 >= amount) reason = NOT_LOW;
        ok = reason == OK;
    }

    /// @notice Tops `to` up to one full drip. Only `dripper`; reverts with the reason's error when a limit applies.
    function drip(address payable to) external {
        if (msg.sender != dripper) revert NotDripper();
        (bool ok, uint8 reason, uint256 send) = canDrip(to);
        if (!ok) {
            if (reason == GAS_PRICE_TOO_HIGH) revert GasPriceTooHigh(block.basefee);
            if (reason == DAILY_CAP_REACHED) revert DailyCapReached(block.timestamp / 1 days);
            if (reason == UNDERFUNDED) revert Underfunded(address(this).balance, send);
            if (reason == DRIPS_USED) revert DripsUsed(to);
            revert NotLow(to, to.balance);
        }
        uint256 count = drips[to] + 1;
        drips[to] = count;
        dripsOn[block.timestamp / 1 days] += 1;
        emit Dripped(to, send, count);
        (bool sent, ) = to.call{ value: send }("");
        if (!sent) revert SendFailed(to);
    }

    function _base() private view returns (uint256 amount, uint8 reason) {
        amount = GAMES_GAS * block.basefee;
        if (amount < MIN_DRIP) amount = MIN_DRIP;
        if (amount > MAX_DRIP) amount = MAX_DRIP;
        if (ONE_GAME_GAS * block.basefee > MAX_DRIP) return (amount, GAS_PRICE_TOO_HIGH);
        if (dripsOn[block.timestamp / 1 days] >= DAILY_CAP) return (amount, DAILY_CAP_REACHED);
        return (amount, OK);
    }
}
