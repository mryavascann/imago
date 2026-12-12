// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import { FHE, ebool, euint64 } from "@fhevm/solidity/lib/FHE.sol";
import { ZamaEthereumConfig } from "@fhevm/solidity/config/ZamaConfig.sol";
import { IImagoGameReader, IConfidentialToken } from "./ISeason.sol";

/// @notice A receiver of ERC-7984 transfer-and-call (OpenZeppelin Confidential Contracts 0.5.x `IERC7984Receiver`).
interface IERC7984Receiver {
    function onConfidentialTransferReceived(
        address operator,
        address from,
        euint64 amount,
        bytes calldata data
    ) external returns (ebool);
}

/// @title SeasonVaultV3
/// @notice SeasonVaultV2 (same rules, numbers, events and views) plus a one-transaction ticket: the buyer calls
///         `token.confidentialTransferAndCall(vault, encryptedPrice, inputProof, "")` and the token calls
///         `onConfidentialTransferReceived` here, which files the ticket exactly as `buyTicket` does, with
///         `paid = (amount received == price)`, and answers `paid`: when it is false (short balance, wrong amount,
///         more than the price) the token sends the whole received amount back, so nothing is ever kept from a
///         ticket that is not paid in full. `buyTicket` (operator route) still works.
///
///         Ranked seasons for Imago, paid in a confidential (ERC-7984) stablecoin; the vault only READS the game.
///         - Seasons: season 0 is [genesis, genesis + firstLength); season k >= 1 is the k-th `length`-long window
///           after it. Nothing is open before genesis. `genesis` is a constructor parameter (e.g. a round hour).
///         - Tickets (either route) stay pending until anyone proves, with the KMS public decryption of
///           `paid = (transferred == price)`, that the full price arrived. A confirmed
///           ticket splits its price: 85% to its season's pool, 10% to the treasury, 5% to the next season's pool.
///           Only the treasury funds pools: `sponsor` (100% to the open season's pool) and `fundReserve` (a reserve
///           that releases at most `seedPerSeason` into the pool of each season finalized with at least one ranked
///           ticket); same proof.
///         - Score of a ticket: the sum of the game's `scoreX2` over the first `careers` free-mode, non-seed
///           creatures the wallet hatched after buying it (among the first SCAN entries). A ticket is RANKED only if
///           at least one of those creatures fought a battle; unranked tickets get nothing and their money stays in
///           the pool. Late play never helps: a counted creature that hatched or fought at or after the season's end
///           (`lastActive >= end`) is LATE: it adds min(scoreX2, 0), its Radiant card does not count, its Scarred card
///           does, and it does not make the ticket played.
///         - Payout ("ticket back for the top half, weighted bonus towards the top"): with N ranked tickets,
///           k = ceil(N x paidBps / 10000) ranks are paid; each gets a floor F (the price, or pool / k when the pool
///           cannot pay every paid rank the price) plus a share of the rest R weighted by its band (three podium
///           weights, then five percentile bands; a band's weight may be 0: its ranks get exactly F). Rounding dust
///           goes to the next season's pool.
///         - Closing has three phases, each callable by anyone, so a season of a few hundred tickets closes in pages:
///           `count` (reads the game, any number of calls), `finalize` (checks the ranking against the stored keys,
///           pays the treasury, carries the dust), `pay` (prizes in rank order, a page at a time).
///         - Empty seasons need no closing: a season with no ticket (confirmed or pending) is skipped by the next
///           `finalize`, which moves the skipped seasons' pools into the finalized season's pool. A season counts as
///           closed once it is below `nextToFinalize` (finalized or skipped). No keeper is needed.
///         No owner, no admin, no upgrade, no minting.
contract SeasonVaultV3 is ZamaEthereumConfig, IERC7984Receiver {
    // ------------------------------------------------------------------------------------------------------
    // Parameters
    // ------------------------------------------------------------------------------------------------------

    uint16 public constant BPS = 10_000;
    uint16 public constant POOL_BPS = 8_500;
    uint16 public constant TREASURY_BPS = 1_000;
    uint16 public constant NEXT_BPS = 500;
    uint8 private constant MODE_FREE = 1;
    /// @notice Gas given to `game.creaturesOf` when a standing is computed; a list too long to return within it
    ///         (longer than 120 creatures, measured for v1) counts as no careers.
    uint256 public constant LIST_GAS = 80_000;
    /// @notice A standing needs at least this much gas left before the list call (LIST_GAS, the 1/64 the EVM keeps
    ///         back, and a margin), so a caller cannot starve the call into a false "no careers".
    uint256 public constant LIST_GAS_NEEDED = (LIST_GAS * 64) / 63 + 20_000;

    /// @notice Constructor parameters. Weights are per paid rank: podium ranks 1, 2, 3, then five percentile bands
    ///         whose upper ranks are ceil(N x bandBps / 10000); weights never increase from rank 1 down.
    struct Config {
        uint64 price;
        uint8 careers;
        uint64 genesis;
        uint64 firstLength;
        uint64 length;
        uint16 maxTickets;
        uint16 paidBps;
        uint16[3] podiumWeight;
        uint16[5] bandBps;
        uint16[5] bandWeight;
        uint64 seedPerSeason; // reserve released into each season's pool at finalize (0 = no reserve seeding)
    }

    IImagoGameReader public immutable game;
    IConfidentialToken public immutable token;
    address public immutable treasury;
    uint64 public immutable price;
    uint8 public immutable careers;
    uint256 public immutable SCAN;
    uint64 public immutable genesis;
    uint64 public immutable firstLength;
    uint64 public immutable length;
    uint16 public immutable maxTickets;
    uint16 public immutable paidBps;
    uint64 public immutable seedPerSeason;
    /// @dev 8 weights (podium 1..3, bands 1..5), 16 bits each, weight i at bits [16 i, 16 i + 16).
    uint256 private immutable _weights;
    /// @dev 5 band limits in bps, 16 bits each.
    uint256 private immutable _bandBps;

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
        bool counted;
        bool played; // at least one counted creature fought a battle (at counting time)
        uint32 rank; // 1-based rank after finalize (0 = unranked)
        ebool paid;
        uint256 key; // ranking key stored by `count`
    }

    struct Deposit {
        address from;
        uint64 amount;
        uint32 season;
        uint8 kind; // KIND_SPONSOR, KIND_TICKET or KIND_RESERVE
        uint32 pos; // index in the season's pending list
        ebool paid;
    }

    struct Season {
        uint64 pool;
        uint16 pendingTickets;
        uint32 lastOrder;
        uint16 countedTickets;
        uint16 playedTickets;
        bool finalized;
        uint32 ranked; // N, set by finalize
        uint32 paidRanks; // ranks already paid by `pay`
        uint64 prizePool; // the pool the prizes are computed from (set by finalize, seed included)
        uint64 seeded; // reserve released into this season's pool at finalize
        address[] tickets; // confirmed, in confirmation order
        uint256[] pending; // unresolved deposit ids
        address[] order; // ranked wallets, best first (set by finalize)
    }

    /// @notice Deposit kinds.
    uint8 public constant KIND_SPONSOR = 0;
    uint8 public constant KIND_TICKET = 1;
    uint8 public constant KIND_RESERVE = 2;

    /// @notice Season phases (see `phase`).
    uint8 public constant PHASE_UPCOMING = 0;
    uint8 public constant PHASE_OPEN = 1;
    uint8 public constant PHASE_ENDED = 2;
    uint8 public constant PHASE_COUNTING = 3;
    uint8 public constant PHASE_FINALIZED = 4;

    mapping(uint256 => Season) private _seasons;
    mapping(uint256 => mapping(address => Ticket)) private _tickets;
    mapping(uint256 => Deposit) private _deposits;
    uint256 public depositCount;
    /// @notice Treasury share of confirmed tickets not paid out yet (paid at the next finalize).
    uint64 public treasuryDue;
    /// @notice Confirmed reserve not released yet (see `seedPerSeason`).
    uint64 public reserve;
    /// @notice The first season not closed yet: every season below it is finalized or was skipped (empty).
    uint256 public nextToFinalize;

    // ------------------------------------------------------------------------------------------------------
    // Events and errors
    // ------------------------------------------------------------------------------------------------------

    event Deposited(
        uint256 indexed depositId,
        uint256 indexed season,
        address indexed from,
        uint64 amount,
        uint8 kind,
        uint32 order,
        uint32 startIndex,
        bytes32 paid
    );
    event Resolved(uint256 indexed depositId, uint256 indexed season, address indexed from, bool paid);
    event ReserveFunded(uint256 indexed depositId, uint64 amount, uint64 reserve);
    event Seeded(uint256 indexed season, uint64 amount, uint64 reserveLeft);
    event Counted(uint256 indexed season, address indexed wallet, int256 scoreX2, uint256 radiant, uint256 scarred, bool played);
    event Finalized(uint256 indexed season, uint256 ranked, uint256 paidRanks, uint64 pool, uint64 floor, uint64 dust);
    event PrizePaid(uint256 indexed season, uint256 rank, address indexed wallet, uint64 amount);
    event TreasuryPaid(uint256 indexed season, address indexed treasury, uint64 amount);

    error NotToken(address caller);
    error NoOpenSeason();
    error NotOperator(address wallet);
    error NotTreasury();
    error AlreadyHasTicket(uint256 season, address wallet);
    error SeasonFull(uint256 season);
    error ZeroAmount();
    error UnknownDeposit(uint256 depositId);
    error NoTicket(uint256 season, address wallet);
    error SeasonNotEnded(uint256 season);
    error SeasonFinalized(uint256 season);
    error NotFinalized(uint256 season);
    error PreviousSeasonOpen(uint256 season);
    error PendingTickets(uint256 season, uint256 count);
    error UncountedTickets(uint256 season, uint256 uncounted);
    error NotCountable(address wallet);
    error Unsettled(uint256 creatureId);
    error WrongTicketCount(uint256 expected, uint256 given);
    error NotRanked(address wallet);
    error WrongOrder(uint256 index);
    error AllPaid(uint256 season);
    error LowGas(uint256 left, uint256 needed);
    error BadParameters();

    constructor(IImagoGameReader game_, IConfidentialToken token_, address treasury_, Config memory c) {
        if (
            address(game_) == address(0) ||
            address(token_) == address(0) ||
            treasury_ == address(0) ||
            c.price == 0 ||
            c.careers == 0 ||
            c.firstLength == 0 ||
            c.length == 0 ||
            c.maxTickets == 0 ||
            c.paidBps == 0 ||
            c.paidBps > BPS ||
            c.bandBps[4] != c.paidBps ||
            c.podiumWeight[0] == 0
        ) revert BadParameters();
        uint256 w;
        uint256 lastW = type(uint256).max;
        for (uint256 i = 0; i < 8; i++) {
            uint256 x = i < 3 ? c.podiumWeight[i] : c.bandWeight[i - 3];
            if (x > lastW) revert BadParameters(); // non-increasing from rank 1 down
            lastW = x;
            w |= x << (16 * i);
        }
        uint256 b;
        for (uint256 i = 0; i < 5; i++) {
            if (c.bandBps[i] == 0 || (i > 0 && c.bandBps[i] <= c.bandBps[i - 1])) revert BadParameters(); // ascending
            b |= uint256(c.bandBps[i]) << (16 * i);
        }
        game = game_;
        token = token_;
        treasury = treasury_;
        price = c.price;
        careers = c.careers;
        SCAN = uint256(c.careers) + 5;
        genesis = c.genesis;
        firstLength = c.firstLength;
        length = c.length;
        maxTickets = c.maxTickets;
        paidBps = c.paidBps;
        seedPerSeason = c.seedPerSeason;
        _weights = w;
        _bandBps = b;
    }

    /// @notice The weight of each band (podium ranks 1..3, then the five percentile bands) and the band limits.
    function bands() external view returns (uint16[8] memory weights, uint16[5] memory limitsBps) {
        for (uint256 i = 0; i < 8; i++) weights[i] = _w(i);
        for (uint256 i = 0; i < 5; i++) limitsBps[i] = uint16(_bandBps >> (16 * i));
    }

    // ------------------------------------------------------------------------------------------------------
    // Deposits
    // ------------------------------------------------------------------------------------------------------

    /// @notice Buys this season's ticket: pulls `price` from the sender (the vault must be its operator). Pending
    ///         until `confirm`. One ticket per wallet per season; a rejected one may be bought again. The ticket is
    ///         written before the token is called (checks-effects-interactions).
    function buyTicket() external returns (uint256 depositId) {
        (uint256 s, uint256 id, uint32 order, uint32 startIndex) = _newTicket(msg.sender, true);
        depositId = id;
        ebool paid = _pull(depositId, price);
        _tickets[s][msg.sender].paid = paid;
        emit Deposited(depositId, s, msg.sender, price, KIND_TICKET, order, startIndex, ebool.unwrap(paid));
    }

    /// @notice The one-transaction ticket: called by the season token inside
    ///         `confidentialTransferAndCall(vault, amount, ...)` after it moved `amount` (what really moved: zero when
    ///         the balance is short) from `from` to the vault. Files `from`'s ticket for the open season exactly as
    ///         `buyTicket` does (same checks, same event, pending until `confirm`) with
    ///         `paid = (amount == price)`, and answers `paid`: on false the token sends `amount` back to `from`, so a
    ///         short, smaller or larger payment keeps nothing in the vault and `confirm` deletes the ticket (it may be
    ///         bought again). Only the season token may call it; `operator` and `data` are not used.
    function onConfidentialTransferReceived(
        address,
        address from,
        euint64 amount,
        bytes calldata
    ) external returns (ebool paid) {
        if (msg.sender != address(token)) revert NotToken(msg.sender);
        (uint256 s, uint256 depositId, uint32 order, uint32 startIndex) = _newTicket(from, false);
        paid = FHE.eq(amount, price);
        FHE.allowThis(paid);
        FHE.allowTransient(paid, msg.sender); // the token reads the answer to decide the refund
        FHE.makePubliclyDecryptable(paid);
        _deposits[depositId].paid = paid;
        _tickets[s][from].paid = paid;
        emit Deposited(depositId, s, from, price, KIND_TICKET, order, startIndex, ebool.unwrap(paid));
    }

    /// @dev Checks and writes a pending ticket of `wallet` for the open season and its deposit (V2's `buyTicket`
    ///      before the token call). `viaOperator`: the vault will pull the price (needs operator rights).
    function _newTicket(
        address wallet,
        bool viaOperator
    ) private returns (uint256 s, uint256 depositId, uint32 order, uint32 startIndex) {
        s = _openSeason();
        Ticket storage t = _tickets[s][wallet];
        if (t.state != TicketState.None) revert AlreadyHasTicket(s, wallet);
        Season storage se = _seasons[s];
        if (se.tickets.length + se.pendingTickets >= maxTickets) revert SeasonFull(s);
        startIndex = uint32(game.creaturesOf(wallet).length);
        order = ++se.lastOrder;
        se.pendingTickets++;
        depositId = _record(wallet, s, price, KIND_TICKET, viaOperator);
        t.state = TicketState.Pending;
        t.order = order;
        t.startIndex = startIndex;
        t.depositId = uint64(depositId);
    }

    /// @notice The treasury's announced pool seeding: adds `amount` to the open season's pool (100%), pending until
    ///         `confirm`. Only the treasury (anyone else could inflate a pool with freely minted test tokens).
    function sponsor(uint64 amount) external returns (uint256 depositId) {
        if (msg.sender != treasury) revert NotTreasury();
        if (amount == 0) revert ZeroAmount();
        uint256 s = _openSeason();
        depositId = _record(msg.sender, s, amount, KIND_SPONSOR, true);
        ebool paid = _pull(depositId, amount);
        emit Deposited(depositId, s, msg.sender, amount, KIND_SPONSOR, 0, 0, ebool.unwrap(paid));
    }

    /// @notice Treasury only: adds `amount` to the reserve, pending until `confirm`. The reserve releases at most
    ///         `seedPerSeason` into a season's pool when that season is finalized with a ranked ticket. Allowed before genesis (the
    ///         deposit is filed under season 0 for `pendingDeposits`).
    function fundReserve(uint64 amount) external returns (uint256 depositId) {
        if (msg.sender != treasury) revert NotTreasury();
        if (amount == 0) revert ZeroAmount();
        (, uint256 s) = seasonAt(uint64(block.timestamp));
        depositId = _record(msg.sender, s, amount, KIND_RESERVE, true);
        ebool paid = _pull(depositId, amount);
        emit Deposited(depositId, s, msg.sender, amount, KIND_RESERVE, 0, 0, ebool.unwrap(paid));
    }

    function _record(address from, uint256 s, uint64 amount, uint8 kind, bool viaOperator) private returns (uint256 id) {
        if (viaOperator && !token.isOperator(from, address(this))) revert NotOperator(from);
        id = ++depositCount;
        Season storage se = _seasons[s];
        Deposit storage d = _deposits[id];
        d.from = from;
        d.amount = amount;
        d.season = uint32(s);
        d.kind = kind;
        d.pos = uint32(se.pending.length);
        se.pending.push(id);
    }

    /// @dev Pulls `amount` from the sender and publishes `paid = (transferred == amount)`.
    function _pull(uint256 id, uint64 amount) private returns (ebool paid) {
        euint64 fee = FHE.asEuint64(amount);
        FHE.allowTransient(fee, address(token));
        euint64 got = token.confidentialTransferFrom(msg.sender, address(this), fee);
        paid = FHE.eq(got, amount);
        FHE.allowThis(paid);
        FHE.makePubliclyDecryptable(paid);
        _deposits[id].paid = paid;
    }

    /// @notice Resolves a deposit with the KMS public decryption of its `paid` handle; anyone, once per deposit.
    ///         Paid: a ticket is confirmed (85% pool, 10% treasury, 5% next season); a sponsor amount goes to its
    ///         season's pool, or to the open season's if its own is closed (finalized or skipped). Not paid: the
    ///         deposit is deleted.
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

        if (d.kind == KIND_TICKET) {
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
        } else if (ok && d.kind == KIND_RESERVE) {
            reserve += d.amount;
            emit ReserveFunded(depositId, d.amount, reserve);
        } else if (ok) {
            uint256 target = s;
            if (_closed(s)) (, target) = seasonAt(uint64(block.timestamp));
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
    // Closing: count, finalize, pay
    // ------------------------------------------------------------------------------------------------------

    /// @notice Phase 1, after the season's end, any number of calls by anyone: reads each wallet's confirmed ticket
    ///         from the game and stores its ranking key and whether it played. The score is what the game shows at
    ///         the moment of counting, under the late rule: a creature active at or after the season's end adds at most
    ///         0 and no Radiant card, so playing on after the end never raises a ticket. Every counted creature that is
    ///         not late must have its last battle settled first (`Unsettled`: anyone can settle it in the game).
    function count(uint256 season, address[] calldata wallets) external {
        (, uint64 end) = seasonWindow(season);
        if (block.timestamp < end) revert SeasonNotEnded(season);
        Season storage se = _seasons[season];
        if (_closed(season)) revert SeasonFinalized(season);
        for (uint256 i = 0; i < wallets.length; i++) {
            Ticket storage t = _tickets[season][wallets[i]];
            if (t.state != TicketState.Confirmed || t.counted) revert NotCountable(wallets[i]);
            (int256 score, uint256 radiant, uint256 scarred, , bool played, uint32 unsettled) = _standing(
                wallets[i],
                t.startIndex,
                end
            );
            if (unsettled != 0) revert Unsettled(unsettled);
            t.counted = true;
            t.played = played;
            t.key = _key(score, radiant, scarred, t.order);
            se.countedTickets++;
            if (played) se.playedTickets++;
            emit Counted(season, wallets[i], score, radiant, scarred, played);
        }
    }

    /// @notice Phase 2: checks the ranking against the stored keys, fixes every rank's prize, carries the dust to
    ///         the next season's pool and pays the treasury its due. `ranked` is exactly the played tickets, each
    ///         once, best first: score descending, then more radiant, then fewer scarred, then the earlier ticket.
    ///         With no played ticket the whole pool rolls over.
    ///         Every earlier season not closed yet must be empty (no confirmed and no pending ticket; else
    ///         `PreviousSeasonOpen(thatSeason)`): those seasons are skipped, their pools (5% shares, carried dust,
    ///         sponsor deposits) are moved into this season's pool and zeroed. The reserve seed (at most
    ///         `seedPerSeason`) is taken only when at least one ticket is ranked.
    function finalize(uint256 season, address[] calldata ranked) external {
        (, uint64 end) = seasonWindow(season);
        if (block.timestamp < end) revert SeasonNotEnded(season);
        Season storage se = _seasons[season];
        if (_closed(season)) revert SeasonFinalized(season);
        se.pool += _skipEmpty(season); // the skipped seasons' pools
        if (se.pendingTickets != 0) revert PendingTickets(season, se.pendingTickets);
        if (se.countedTickets != se.tickets.length) revert UncountedTickets(season, se.tickets.length - se.countedTickets);
        uint256 n = ranked.length;
        if (n != se.playedTickets) revert WrongTicketCount(se.playedTickets, n);

        uint256 prev = type(uint256).max;
        for (uint256 i = 0; i < n; i++) {
            Ticket storage t = _tickets[season][ranked[i]];
            if (!t.counted || !t.played) revert NotRanked(ranked[i]);
            uint256 key = t.key;
            if (key >= prev) revert WrongOrder(i);
            prev = key;
            t.rank = uint32(i + 1);
            se.order.push(ranked[i]);
        }

        uint64 seed = n == 0 ? 0 : (reserve < seedPerSeason ? reserve : seedPerSeason);
        reserve -= seed;
        uint64 pool = se.pool + seed;
        se.pool = pool;
        se.seeded = seed;
        (uint256 k, uint256 floor, , , uint256 total) = _layout(n, pool);
        uint64 dust = pool - uint64(total);
        se.finalized = true;
        nextToFinalize = season + 1;
        se.ranked = uint32(n);
        se.prizePool = pool;
        _seasons[season + 1].pool += dust;
        uint64 due = treasuryDue;
        treasuryDue = 0;
        if (seed > 0) emit Seeded(season, seed, reserve);
        emit Finalized(season, n, k, pool, uint64(floor), dust);
        if (due > 0) {
            _transfer(treasury, due);
            emit TreasuryPaid(season, treasury, due);
        }
    }

    /// @dev Checks that every season in [nextToFinalize, season) is empty and moves their pools out (zeroed).
    function _skipEmpty(uint256 season) private returns (uint64 carry) {
        for (uint256 s = nextToFinalize; s < season; s++) {
            Season storage sk = _seasons[s];
            uint64 p = sk.pool;
            if (sk.pendingTickets != 0 || sk.tickets.length != 0) revert PreviousSeasonOpen(s);
            if (p != 0) {
                carry += p;
                sk.pool = 0;
            }
        }
    }

    /// @dev Closed = finalized or skipped. Every finalized season is below `nextToFinalize` (it only grows, to the
    ///      finalized season + 1), so `season < nextToFinalize` alone is `finalized || season < nextToFinalize`.
    function _closed(uint256 season) private view returns (bool) {
        return season < nextToFinalize;
    }

    /// @dev A confirmed or pending ticket: the season needs counting and finalizing (it cannot be skipped).
    function _hasTickets(uint256 season) private view returns (bool) {
        Season storage se = _seasons[season];
        return se.pendingTickets != 0 || se.tickets.length != 0;
    }

    /// @notice Phase 3: pays the next unpaid ranks in order, at most `max` in this call. Zero prizes are skipped
    ///         but counted as paid. A skipped season has no paid rank (`AllPaid`).
    function pay(uint256 season, uint256 max) external {
        Season storage se = _seasons[season];
        if (!_closed(season)) revert NotFinalized(season);
        (uint256 k, uint256 floor, uint256 rest, uint256 sw, ) = _layout(se.ranked, se.prizePool);
        uint256 from = se.paidRanks;
        if (from >= k) revert AllPaid(season);
        uint256 to = from + max > k ? k : from + max;
        se.paidRanks = uint32(to);
        uint256[8] memory up = _ups(se.ranked, k);
        for (uint256 r = from + 1; r <= to; r++) {
            address w = se.order[r - 1];
            uint64 amount = uint64(_prizeOf(r, floor, rest, sw, up));
            if (amount > 0) _transfer(w, amount);
            emit PrizePaid(season, r, w, amount);
        }
    }

    function _transfer(address to, uint64 amount) private {
        euint64 p = FHE.asEuint64(amount);
        FHE.allowTransient(p, address(token));
        token.confidentialTransfer(to, p);
    }

    /// @dev Bigger is better: score, then radiant, then fewer scarred, then the earlier ticket.
    function _key(int256 score, uint256 radiant, uint256 scarred, uint32 order) private pure returns (uint256) {
        return
            (uint256(score + (1 << 40)) << 96) |
            (radiant << 64) |
            ((uint256(type(uint32).max) - scarred) << 32) |
            (uint256(type(uint32).max) - order);
    }

    // ------------------------------------------------------------------------------------------------------
    // Prize math (exact integers)
    // ------------------------------------------------------------------------------------------------------

    function _w(uint256 band) private view returns (uint16) {
        return uint16(_weights >> (16 * band));
    }

    /// @dev Upper rank (inclusive) of each band for N ranked tickets and k paid ranks.
    function _ups(uint256 n, uint256 k) private view returns (uint256[8] memory up) {
        uint256 prev;
        for (uint256 b = 0; b < 8; b++) {
            uint256 lim = b < 3 ? b + 1 : (n * uint16(_bandBps >> (16 * (b - 3))) + BPS - 1) / BPS;
            uint256 u = lim > prev ? lim : prev;
            if (u > k) u = k;
            up[b] = u;
            prev = u;
        }
    }

    /// @dev k paid ranks, floor F, rest R, weight sum, and the total of all prizes.
    function _layout(
        uint256 n,
        uint256 pool
    ) private view returns (uint256 k, uint256 floor, uint256 rest, uint256 sw, uint256 total) {
        if (n == 0) return (0, 0, 0, 0, 0);
        k = (n * paidBps + BPS - 1) / BPS;
        floor = k * price <= pool ? price : pool / k;
        rest = pool - k * floor;
        uint256[8] memory up = _ups(n, k);
        uint256 prev;
        for (uint256 b = 0; b < 8; b++) {
            sw += (up[b] - prev) * _w(b);
            prev = up[b];
        }
        total = k * floor;
        prev = 0;
        for (uint256 b = 0; b < 8; b++) {
            if (sw > 0) total += (up[b] - prev) * ((rest * _w(b)) / sw);
            prev = up[b];
        }
    }

    function _prizeOf(uint256 rank, uint256 floor, uint256 rest, uint256 sw, uint256[8] memory up) private view returns (uint256) {
        for (uint256 b = 0; b < 8; b++) {
            if (rank <= up[b]) return floor + (sw > 0 ? (rest * _w(b)) / sw : 0);
        }
        return 0;
    }

    /// @notice Prize of `rank` (1-based) among N ranked tickets with this pool (0 below the paid ranks).
    function prizeAt(uint256 n, uint64 pool, uint256 rank) public view returns (uint64) {
        (uint256 k, uint256 floor, uint256 rest, uint256 sw, ) = _layout(n, pool);
        if (rank == 0 || rank > k) return 0;
        return uint64(_prizeOf(rank, floor, rest, sw, _ups(n, k)));
    }

    /// @notice Every paid rank's prize among N ranked tickets with this pool, and the dust left over.
    function prizeList(uint256 n, uint64 pool) public view returns (uint64[] memory prizes, uint64 dust) {
        (uint256 k, uint256 floor, uint256 rest, uint256 sw, uint256 total) = _layout(n, pool);
        uint256[8] memory up = _ups(n, k);
        prizes = new uint64[](k);
        for (uint256 r = 1; r <= k; r++) prizes[r - 1] = uint64(_prizeOf(r, floor, rest, sw, up));
        dust = pool - uint64(total);
    }

    /// @notice The prize table of a season as it stands: closed, its fixed prizes (none for a skipped season);
    ///         otherwise the projection for the confirmed tickets so far (all assumed to play) and the projected pool
    ///         (stored pool + `projectedSeed` + `projectedCarry`).
    function prizeTable(uint256 season) external view returns (uint64[] memory prizes, uint64 dust) {
        Season storage se = _seasons[season];
        if (_closed(season)) return prizeList(se.ranked, se.prizePool);
        return prizeList(se.tickets.length, se.pool + projectedSeed(season) + projectedCarry(season));
    }

    /// @notice The reserve seed of a season. Closed: what it got (0 for a skipped season). Otherwise the
    ///         projection: the reserve left after every earlier season not closed yet that has a ticket (confirmed
    ///         or pending) takes `seedPerSeason`, capped at `seedPerSeason`. It assumes each of those seasons ends
    ///         with a ranked ticket; a season finalized with none takes no seed, so later seeds can only be higher.
    function projectedSeed(uint256 season) public view returns (uint64) {
        if (_closed(season)) return _seasons[season].seeded;
        uint256 left = reserve;
        for (uint256 s = nextToFinalize; s < season && left > 0; s++) {
            if (_hasTickets(s)) left = left > seedPerSeason ? left - seedPerSeason : 0;
        }
        return uint64(left < seedPerSeason ? left : seedPerSeason);
    }

    /// @notice The pools a season not closed yet will take from the empty seasons directly before it (they are
    ///         skipped when it is finalized): the stored pools of seasons season-1, season-2, ... down to the first
    ///         one that has a ticket or is closed. 0 for a closed season.
    function projectedCarry(uint256 season) public view returns (uint64 carry) {
        if (_closed(season)) return 0;
        uint256 first = nextToFinalize;
        for (uint256 s = season; s > first; ) {
            s--;
            if (_hasTickets(s)) break;
            carry += _seasons[s].pool;
        }
    }

    /// @notice The earliest ended season not closed yet that has a ticket (confirmed or pending): the one to
    ///         count and finalize next. `any` is false when there is none (empty ended seasons need no closing).
    function nextToClose() external view returns (bool any, uint256 season) {
        (bool open, uint256 current) = seasonAt(uint64(block.timestamp));
        if (!open) return (false, 0);
        for (uint256 s = nextToFinalize; s < current; s++) {
            if (_hasTickets(s)) return (true, s);
        }
    }

    // ------------------------------------------------------------------------------------------------------
    // Standing
    // ------------------------------------------------------------------------------------------------------

    /// @notice Live standing of a wallet's ticket, read from the game: score (x2), radiant and scarred cards among
    ///         the counted careers, the counted creature ids (`creatures`), whether any of them fought, and the first counted
    ///         creature whose last battle is not settled yet (0 = none).
    function standing(
        uint256 season,
        address wallet
    )
        external
        view
        returns (int256 scoreX2, uint256 radiant, uint256 scarred, uint32[] memory creatures, bool played, uint32 unsettled)
    {
        Ticket storage t = _tickets[season][wallet];
        if (t.state == TicketState.None) revert NoTicket(season, wallet);
        (, uint64 end) = seasonWindow(season);
        return _standing(wallet, t.startIndex, end);
    }

    /// @dev A counted creature with `lastActive >= end` is late: min(scoreX2, 0), no Radiant, Scarred counts, not
    ///      played, no settlement check. During the open season nothing can be late (lastActive <= now < end).
    function _standing(
        address wallet,
        uint32 startIndex,
        uint64 end
    )
        private
        view
        returns (int256 scoreX2, uint256 radiant, uint256 scarred, uint32[] memory creatures, bool played, uint32 unsettled)
    {
        uint32[] memory ids;
        if (gasleft() < LIST_GAS_NEEDED) revert LowGas(gasleft(), LIST_GAS_NEEDED);
        try game.creaturesOf{ gas: LIST_GAS }(wallet) returns (uint32[] memory list) {
            ids = list;
        } catch {
            return (0, 0, 0, new uint32[](0), false, 0); // list too long to read: no careers
        }
        uint256 stop = startIndex + SCAN;
        if (stop > ids.length) stop = ids.length;
        uint32[] memory found = new uint32[](careers);
        uint256 k;
        for (uint256 i = startIndex; i < stop && k < careers; i++) {
            IImagoGameReader.CreatureView memory c = game.getCreature(ids[i]);
            if (c.mode != MODE_FREE || c.seed) continue;
            found[k++] = ids[i];
            if (c.evoClass == IImagoGameReader.EvoClass.Scarred) scarred++;
            if (c.lastActive >= end) {
                if (c.scoreX2 < 0) scoreX2 += c.scoreX2; // late: never a positive amount
                continue;
            }
            scoreX2 += c.scoreX2;
            if (c.battlesPlayed > 0) played = true;
            if (!c.lastBattleSettled && unsettled == 0) unsettled = ids[i];
            if (c.evoClass == IImagoGameReader.EvoClass.Radiant) radiant++;
        }
        creatures = new uint32[](k);
        for (uint256 i = 0; i < k; i++) creatures[i] = found[i];
    }

    // ------------------------------------------------------------------------------------------------------
    // Season clock and views
    // ------------------------------------------------------------------------------------------------------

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

    /// @notice Phase of a season and its progress: UPCOMING / OPEN (done = total = 0); ENDED (nothing counted;
    ///         total = confirmed); COUNTING (done = counted of total = confirmed); FINALIZED (done = paid ranks of
    ///         total = paid ranks k; a skipped season: done = total = 0).
    function phase(uint256 season) external view returns (uint8 p, uint256 done, uint256 total) {
        Season storage se = _seasons[season];
        if (_closed(season)) {
            (uint256 k, , , , ) = _layout(se.ranked, se.prizePool);
            return (PHASE_FINALIZED, se.paidRanks, k);
        }
        (uint64 start, uint64 end) = seasonWindow(season);
        if (block.timestamp < start) return (PHASE_UPCOMING, 0, 0);
        if (block.timestamp < end) return (PHASE_OPEN, 0, 0);
        if (se.countedTickets == 0) return (PHASE_ENDED, 0, se.tickets.length);
        return (PHASE_COUNTING, se.countedTickets, se.tickets.length);
    }

    struct SeasonView {
        uint64 start;
        uint64 end;
        uint256 confirmed;
        uint256 pendingTickets;
        uint64 pool; // closed: the prize pool (seed and carry included; 0 if skipped); otherwise PROJECTED (stored + seed + carry)
        uint64 seed; // closed: the seed taken (0 if skipped); otherwise the projected seed
        bool finalized; // closed: finalized or skipped
        uint256 countedTickets;
        uint256 playedTickets;
        uint256 ranked;
        uint256 paidRanks;
    }

    /// @notice A season at a glance. `finalized` means closed (finalized, or skipped as empty: then pool, seed and
    ///         ranked are 0). For a season not closed yet, `pool` is the projection: stored pool + `projectedSeed` +
    ///         `projectedCarry`, and `seed` is `projectedSeed`.
    function seasonInfo(uint256 season) external view returns (SeasonView memory v) {
        Season storage se = _seasons[season];
        (v.start, v.end) = seasonWindow(season);
        v.confirmed = se.tickets.length;
        v.pendingTickets = se.pendingTickets;
        v.seed = projectedSeed(season);
        v.finalized = _closed(season);
        v.pool = v.finalized ? se.pool : se.pool + v.seed + projectedCarry(season);
        v.countedTickets = se.countedTickets;
        v.playedTickets = se.playedTickets;
        v.ranked = se.ranked;
        v.paidRanks = se.paidRanks;
    }

    function ticketList(uint256 season) external view returns (address[] memory) {
        return _seasons[season].tickets;
    }

    /// @notice Confirmed tickets of a season that are not counted yet (anyone may `count` them).
    function uncounted(uint256 season) external view returns (address[] memory list) {
        Season storage se = _seasons[season];
        list = new address[](se.tickets.length - se.countedTickets);
        uint256 j;
        for (uint256 i = 0; i < se.tickets.length; i++) {
            if (!_tickets[season][se.tickets[i]].counted) list[j++] = se.tickets[i];
        }
    }

    /// @notice Ranked wallets of a finalized season, best first.
    function rankedList(uint256 season) external view returns (address[] memory) {
        return _seasons[season].order;
    }

    function ticketOf(uint256 season, address wallet) external view returns (Ticket memory) {
        return _tickets[season][wallet];
    }

    function counted(uint256 season, address wallet) external view returns (bool) {
        return _tickets[season][wallet].counted;
    }

    function rankOf(uint256 season, address wallet) external view returns (uint256) {
        return _tickets[season][wallet].rank;
    }

    /// @notice A wallet's prize in a closed season (0 when unranked, below the paid ranks, or skipped).
    function prizeOf(uint256 season, address wallet) external view returns (uint64) {
        Season storage se = _seasons[season];
        if (!_closed(season)) return 0;
        return prizeAt(se.ranked, se.prizePool, _tickets[season][wallet].rank);
    }

    function pendingDeposits(uint256 season) external view returns (uint256[] memory) {
        return _seasons[season].pending;
    }

    function getDeposit(uint256 depositId) external view returns (Deposit memory d) {
        d = _deposits[depositId];
        if (d.from == address(0)) revert UnknownDeposit(depositId);
    }
}
