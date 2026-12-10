// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import { FHE, ebool, euint64 } from "@fhevm/solidity/lib/FHE.sol";
import { ZamaEthereumConfig } from "@fhevm/solidity/config/ZamaConfig.sol";
import { IImagoGameReader, IConfidentialToken } from "./ISeason.sol";

/// @title SeasonVault
/// @notice Ranked seasons for Imago, paid in a confidential (ERC-7984) stablecoin. The vault only READS the game.
///         - Seasons: season 0 is [genesis, genesis + firstLength); season k >= 1 is the k-th `length`-long window
///           after it. Nothing is open before genesis.
///         - Deposits (tickets and pool sponsoring) are pulled from the sender through the operator route and stay
///           pending until anyone proves, with the KMS public decryption of `paid = (transferred == amount)`, that
///           the full amount arrived. A token transfer with an insufficient balance moves zero without reverting,
///           so nobody gets a ticket and no pool grows without a proven payment, and the plain accounting below
///           never exceeds what the vault really holds.
///         - A confirmed ticket splits its price: 85% to its season's pool, 10% to the treasury, 5% to the next
///           season's pool. A sponsor deposit goes 100% to the pool.
///         - Score of a ticket: the sum of the game's `scoreX2` over the first `careers` free-mode, non-seed
///           creatures the wallet hatched after buying it (among the first SCAN entries); unfinished careers count
///           as they stand.
///         - Anyone closes a season after its end with the full ranking, which the vault re-checks against the game,
///           and the prizes are paid in the same transaction to the winners' encrypted balances.
///         No owner, no admin, no upgrade, no minting.
contract SeasonVault is ZamaEthereumConfig {
    // ------------------------------------------------------------------------------------------------------
    // Parameters
    // ------------------------------------------------------------------------------------------------------

    uint16 public constant BPS = 10_000;
    uint16 public constant POOL_BPS = 8_500;
    uint16 public constant TREASURY_BPS = 1_000;
    uint16 public constant NEXT_BPS = 500;
    uint8 private constant MODE_FREE = 1;
    /// @notice Gas given to `game.creaturesOf` when a standing is computed. A list too long to return within it
    ///         (longer than 120 creatures; measured in test/Season.hcu.ts) counts as no careers, so one wallet cannot
    ///         make a close too expensive to send.
    uint256 public constant LIST_GAS = 80_000;
    /// @notice A standing needs at least this much gas left before the list call (LIST_GAS, the 1/64 the EVM keeps
    ///         back, and a margin for the call itself), so a closer cannot starve the call into a false "no careers".
    uint256 public constant LIST_GAS_NEEDED = (LIST_GAS * 64) / 63 + 20_000;

    IImagoGameReader public immutable game;
    IConfidentialToken public immutable token;
    address public immutable treasury;
    /// @notice Ticket price in token units (6 decimals).
    uint64 public immutable price;
    /// @notice Careers counted per ticket.
    uint8 public immutable careers;
    /// @notice Creatures after the ticket that are looked at (careers + 5).
    uint256 public immutable SCAN;
    /// @notice Start of season 0 (unix time).
    uint64 public immutable genesis;
    uint64 public immutable firstLength;
    uint64 public immutable length;
    /// @notice Tickets per season (pending + confirmed).
    uint16 public immutable maxTickets;

    // ------------------------------------------------------------------------------------------------------
    // State
    // ------------------------------------------------------------------------------------------------------

    enum TicketState {
        None,
        Pending,
        Confirmed
    }

    struct Ticket {
        TicketState state;
        uint32 order; // 1, 2, ... in buying order within the season
        uint32 startIndex; // game.creaturesOf(wallet).length when the ticket was bought
        uint64 depositId;
        ebool paid;
    }

    struct Deposit {
        address from;
        uint64 amount;
        uint32 season;
        bool ticket;
        uint32 pos; // index in the season's pending list
        ebool paid;
    }

    struct Prize {
        address wallet;
        uint64 amount;
    }

    struct Season {
        uint64 pool;
        uint16 pendingTickets;
        uint32 lastOrder;
        bool closed;
        address[] tickets; // confirmed, in confirmation order
        uint256[] pending; // unresolved deposit ids (tickets and sponsors)
        Prize[] winners;
    }

    mapping(uint256 => Season) private _seasons;
    mapping(uint256 => mapping(address => Ticket)) private _tickets;
    mapping(uint256 => Deposit) private _deposits;
    uint256 public depositCount;
    /// @notice Treasury share of confirmed tickets not paid out yet (paid at the next season close).
    uint64 public treasuryDue;

    // ------------------------------------------------------------------------------------------------------
    // Events and errors
    // ------------------------------------------------------------------------------------------------------

    /// @notice A deposit was pulled; `paid` is the publicly decryptable proof handle (true = the full amount).
    event Deposited(
        uint256 indexed depositId,
        uint256 indexed season,
        address indexed from,
        uint64 amount,
        bool ticket,
        uint32 order,
        uint32 startIndex,
        bytes32 paid
    );
    /// @notice A deposit was resolved with its proof: paid (ticket confirmed / pool credited) or deleted.
    event Resolved(uint256 indexed depositId, uint256 indexed season, address indexed from, bool paid);
    event PrizePaid(uint256 indexed season, uint256 rank, address indexed wallet, uint64 amount);
    event TreasuryPaid(uint256 indexed season, address indexed treasury, uint64 amount);
    event SeasonClosed(uint256 indexed season, uint256 tickets, uint64 pool, uint64 paid, uint64 carried);

    error NoOpenSeason();
    error NotOperator(address wallet);
    error AlreadyHasTicket(uint256 season, address wallet);
    error SeasonFull(uint256 season);
    error ZeroAmount();
    error UnknownDeposit(uint256 depositId);
    error NoTicket(uint256 season, address wallet);
    error SeasonNotEnded(uint256 season);
    error SeasonAlreadyClosed(uint256 season);
    error PreviousSeasonOpen(uint256 season);
    error PendingTickets(uint256 season, uint256 count);
    error WrongTicketCount(uint256 expected, uint256 given);
    error NotATicket(address wallet);
    error WrongOrder(uint256 index);
    error BadParameters();
    error LowGas(uint256 left, uint256 needed);

    constructor(
        IImagoGameReader game_,
        IConfidentialToken token_,
        address treasury_,
        uint64 price_,
        uint8 careers_,
        uint64 genesis_,
        uint64 firstLength_,
        uint64 length_,
        uint16 maxTickets_
    ) {
        if (
            address(game_) == address(0) ||
            address(token_) == address(0) ||
            treasury_ == address(0) ||
            price_ == 0 ||
            careers_ == 0 ||
            firstLength_ == 0 ||
            length_ == 0 ||
            maxTickets_ == 0
        ) revert BadParameters();
        game = game_;
        token = token_;
        treasury = treasury_;
        price = price_;
        careers = careers_;
        SCAN = uint256(careers_) + 5;
        genesis = genesis_;
        firstLength = firstLength_;
        length = length_;
        maxTickets = maxTickets_;
    }

    // ------------------------------------------------------------------------------------------------------
    // Deposits
    // ------------------------------------------------------------------------------------------------------

    /// @notice Buys this season's ticket: pulls `price` from the sender (the vault must be its operator). The
    ///         ticket is pending until `confirm`. One ticket per wallet per season; a rejected one may be bought again.
    ///         The ticket is written before the token is called (checks-effects-interactions).
    function buyTicket() external returns (uint256 depositId) {
        uint256 s = _openSeason();
        Ticket storage t = _tickets[s][msg.sender];
        if (t.state != TicketState.None) revert AlreadyHasTicket(s, msg.sender);
        Season storage se = _seasons[s];
        if (se.tickets.length + se.pendingTickets >= maxTickets) revert SeasonFull(s);
        uint32 startIndex = uint32(game.creaturesOf(msg.sender).length);
        uint32 order = ++se.lastOrder;
        se.pendingTickets++;
        depositId = _record(s, price, true);
        t.state = TicketState.Pending;
        t.order = order;
        t.startIndex = startIndex;
        t.depositId = uint64(depositId);
        ebool paid = _pull(depositId, price);
        t.paid = paid;
        emit Deposited(depositId, s, msg.sender, price, true, order, startIndex, ebool.unwrap(paid));
    }

    /// @notice Adds `amount` to the open season's pool (100%), pending until `confirm`.
    function sponsor(uint64 amount) external returns (uint256 depositId) {
        if (amount == 0) revert ZeroAmount();
        uint256 s = _openSeason();
        depositId = _record(s, amount, false);
        ebool paid = _pull(depositId, amount);
        emit Deposited(depositId, s, msg.sender, amount, false, 0, 0, ebool.unwrap(paid));
    }

    /// @dev Records a pending deposit of the sender (the vault must be its operator).
    function _record(uint256 s, uint64 amount, bool ticket) private returns (uint256 id) {
        if (!token.isOperator(msg.sender, address(this))) revert NotOperator(msg.sender);
        id = ++depositCount;
        Season storage se = _seasons[s];
        Deposit storage d = _deposits[id];
        d.from = msg.sender;
        d.amount = amount;
        d.season = uint32(s);
        d.ticket = ticket;
        d.pos = uint32(se.pending.length);
        se.pending.push(id);
    }

    /// @dev Pulls `amount` from the sender (from is always msg.sender) and publishes
    ///      `paid = (transferred == amount)`.
    function _pull(uint256 id, uint64 amount) private returns (ebool paid) {
        euint64 fee = FHE.asEuint64(amount);
        FHE.allowTransient(fee, address(token));
        euint64 got = token.confidentialTransferFrom(msg.sender, address(this), fee);
        paid = FHE.eq(got, amount);
        FHE.allowThis(paid);
        FHE.makePubliclyDecryptable(paid);
        _deposits[id].paid = paid;
    }

    /// @notice Resolves a deposit with the KMS public decryption of its `paid` handle. Anyone may call it, once
    ///         per deposit. Paid: a ticket is confirmed and its price split (85% pool, 10% treasury, 5% next
    ///         season); a sponsor amount goes to its season's pool (or to the open season's if its own is closed).
    ///         Not paid: the deposit is deleted (a ticket frees its slot).
    function confirm(uint256 depositId, bytes calldata cleartexts, bytes calldata proof) external {
        Deposit memory d = _deposits[depositId];
        if (d.from == address(0)) revert UnknownDeposit(depositId);
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = ebool.unwrap(d.paid);
        FHE.checkSignatures(handles, cleartexts, proof);
        bool ok = abi.decode(cleartexts, (bool));

        uint256 s = d.season;
        Season storage se = _seasons[s];
        _removePending(se, d.pos);
        delete _deposits[depositId];

        if (d.ticket) {
            se.pendingTickets--;
            if (ok) {
                _tickets[s][d.from].state = TicketState.Confirmed;
                se.tickets.push(d.from);
                uint64 toPool = uint64((uint256(d.amount) * POOL_BPS) / BPS);
                uint64 toTreasury = uint64((uint256(d.amount) * TREASURY_BPS) / BPS);
                se.pool += toPool;
                treasuryDue += toTreasury;
                _seasons[s + 1].pool += d.amount - toPool - toTreasury;
            } else {
                delete _tickets[s][d.from];
            }
        } else if (ok) {
            uint256 target = s;
            if (se.closed) (, target) = seasonAt(uint64(block.timestamp));
            _seasons[target].pool += d.amount;
        }
        emit Resolved(depositId, s, d.from, ok);
    }

    function _removePending(Season storage se, uint32 pos) private {
        uint256 last = se.pending.length - 1;
        if (pos != last) {
            uint256 moved = se.pending[last];
            se.pending[pos] = moved;
            _deposits[moved].pos = pos;
        }
        se.pending.pop();
    }

    // ------------------------------------------------------------------------------------------------------
    // Closing
    // ------------------------------------------------------------------------------------------------------

    /// @notice Closes an ended season (in order) and pays its prizes and the treasury's due in this transaction.
    /// @param ranked Every confirmed ticket's wallet exactly once, best first: score descending, then more radiant
    ///        cards, then fewer scarred cards, then the earlier ticket. The vault re-computes each key from the game
    ///        and requires it to be strictly decreasing.
    function closeSeason(uint256 season, address[] calldata ranked) external {
        (, uint64 end) = seasonWindow(season);
        if (block.timestamp < end) revert SeasonNotEnded(season);
        Season storage se = _seasons[season];
        if (se.closed) revert SeasonAlreadyClosed(season);
        if (season > 0 && !_seasons[season - 1].closed) revert PreviousSeasonOpen(season);
        if (se.pendingTickets != 0) revert PendingTickets(season, se.pendingTickets);
        uint256 n = se.tickets.length;
        if (ranked.length != n) revert WrongTicketCount(n, ranked.length);

        uint256 prev = type(uint256).max;
        for (uint256 i = 0; i < n; i++) {
            Ticket storage t = _tickets[season][ranked[i]];
            if (t.state != TicketState.Confirmed) revert NotATicket(ranked[i]);
            (int256 score, uint256 radiant, uint256 scarred, ) = _standing(ranked[i], t.startIndex);
            uint256 key = _key(score, radiant, scarred, t.order);
            if (key >= prev) revert WrongOrder(i);
            prev = key;
        }

        // effects
        uint64 pool = se.pool;
        uint16[3] memory bps = n == 1 ? [BPS, 0, 0] : (n == 2 ? [uint16(6_500), 3_500, 0] : [uint16(5_000), 3_000, 2_000]);
        uint256 places = n < 3 ? n : 3;
        uint64[] memory amounts = new uint64[](places);
        uint64 paid;
        for (uint256 i = 0; i < places; i++) {
            amounts[i] = uint64((uint256(pool) * bps[i]) / BPS);
            paid += amounts[i];
            se.winners.push(Prize(ranked[i], amounts[i]));
        }
        uint64 carried = pool - paid;
        se.closed = true;
        _seasons[season + 1].pool += carried;
        uint64 due = treasuryDue;
        treasuryDue = 0;
        emit SeasonClosed(season, n, pool, paid, carried);

        // interactions
        for (uint256 i = 0; i < places; i++) {
            if (amounts[i] > 0) _pay(ranked[i], amounts[i]);
            emit PrizePaid(season, i + 1, ranked[i], amounts[i]);
        }
        if (due > 0) {
            _pay(treasury, due);
            emit TreasuryPaid(season, treasury, due);
        }
    }

    function _pay(address to, uint64 amount) private {
        euint64 p = FHE.asEuint64(amount);
        FHE.allowTransient(p, address(token));
        token.confidentialTransfer(to, p);
    }

    /// @dev Bigger is better: score, then radiant, then fewer scarred, then the earlier ticket. Every part fits its
    ///      field (score of at most 255 careers of int16, counts of at most 255, uint32 order).
    function _key(int256 score, uint256 radiant, uint256 scarred, uint32 order) private pure returns (uint256) {
        return
            (uint256(score + (1 << 40)) << 96) |
            (radiant << 64) |
            ((uint256(type(uint32).max) - scarred) << 32) |
            (uint256(type(uint32).max) - order);
    }

    // ------------------------------------------------------------------------------------------------------
    // Standing
    // ------------------------------------------------------------------------------------------------------

    /// @notice Live standing of a wallet's ticket, read from the game: score (x2), radiant and scarred cards among
    ///         the counted careers, and the counted creature ids.
    function standing(
        uint256 season,
        address wallet
    ) external view returns (int256 scoreX2, uint256 radiant, uint256 scarred, uint32[] memory counted) {
        Ticket storage t = _tickets[season][wallet];
        if (t.state == TicketState.None) revert NoTicket(season, wallet);
        return _standing(wallet, t.startIndex);
    }

    function _standing(
        address wallet,
        uint32 startIndex
    ) private view returns (int256 scoreX2, uint256 radiant, uint256 scarred, uint32[] memory counted) {
        uint32[] memory ids;
        if (gasleft() < LIST_GAS_NEEDED) revert LowGas(gasleft(), LIST_GAS_NEEDED);
        try game.creaturesOf{ gas: LIST_GAS }(wallet) returns (uint32[] memory list) {
            ids = list;
        } catch {
            return (0, 0, 0, new uint32[](0)); // list too long to read: no careers
        }
        uint256 stop = startIndex + SCAN;
        if (stop > ids.length) stop = ids.length;
        uint32[] memory found = new uint32[](careers);
        uint256 k;
        for (uint256 i = startIndex; i < stop && k < careers; i++) {
            IImagoGameReader.CreatureView memory c = game.getCreature(ids[i]);
            if (c.mode != MODE_FREE || c.seed) continue;
            found[k++] = ids[i];
            scoreX2 += c.scoreX2;
            if (c.evoClass == IImagoGameReader.EvoClass.Radiant) radiant++;
            else if (c.evoClass == IImagoGameReader.EvoClass.Scarred) scarred++;
        }
        counted = new uint32[](k);
        for (uint256 i = 0; i < k; i++) counted[i] = found[i];
    }

    // ------------------------------------------------------------------------------------------------------
    // Season clock and views
    // ------------------------------------------------------------------------------------------------------

    /// @notice The season open at time `t` (`open` is false before genesis).
    function seasonAt(uint64 t) public view returns (bool open, uint256 season) {
        if (t < genesis) return (false, 0);
        uint64 firstEnd = genesis + firstLength;
        if (t < firstEnd) return (true, 0);
        return (true, 1 + (t - firstEnd) / length);
    }

    function seasonWindow(uint256 season) public view returns (uint64 start, uint64 end) {
        uint64 firstEnd = genesis + firstLength;
        if (season == 0) return (genesis, firstEnd);
        start = firstEnd + uint64(season - 1) * length;
        end = start + length;
    }

    function currentSeason() external view returns (bool open, uint256 season, uint64 start, uint64 end) {
        (open, season) = seasonAt(uint64(block.timestamp));
        if (open) (start, end) = seasonWindow(season);
    }

    function _openSeason() private view returns (uint256 s) {
        bool open;
        (open, s) = seasonAt(uint64(block.timestamp));
        if (!open) revert NoOpenSeason();
    }

    function seasonInfo(
        uint256 season
    )
        external
        view
        returns (uint64 start, uint64 end, uint256 confirmed, uint256 pendingTickets, uint64 pool, bool closed)
    {
        Season storage se = _seasons[season];
        (start, end) = seasonWindow(season);
        return (start, end, se.tickets.length, se.pendingTickets, se.pool, se.closed);
    }

    /// @notice Confirmed tickets of a season, in confirmation order.
    function ticketList(uint256 season) external view returns (address[] memory) {
        return _seasons[season].tickets;
    }

    function ticketOf(uint256 season, address wallet) external view returns (Ticket memory) {
        return _tickets[season][wallet];
    }

    /// @notice Prize winners of a closed season, best first, with their amounts.
    function winners(uint256 season) external view returns (Prize[] memory) {
        return _seasons[season].winners;
    }

    /// @notice Unresolved deposits of a season (tickets and sponsors): anyone may `confirm` them.
    function pendingDeposits(uint256 season) external view returns (uint256[] memory) {
        return _seasons[season].pending;
    }

    function getDeposit(uint256 depositId) external view returns (Deposit memory d) {
        d = _deposits[depositId];
        if (d.from == address(0)) revert UnknownDeposit(depositId);
    }
}
