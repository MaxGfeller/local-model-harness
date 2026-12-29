# Cash desk v2

Both entry points must work. Export synchronous apply(dir, command) from store.mjs. Running node cli.mjs DIR processes one JSON object per nonblank input line until EOF and prints one compact JSON result per command. A malformed JSON line returns {"error":"json"} and processing continues. Command shapes are otherwise valid. No chatter. A missing directory starts empty. Calls are serialized.

A batch is {id, at, ops}. IDs, account names and hold keys are arbitrary nonempty strings. Times are nonnegative safe integers. The clock starts at 0. Before validation, look up the batch id. Retrying a successful id with the same command (ignore object key order recursively, preserve array order) returns its exact original receipt even after restart. A different command with that id returns {"error":"conflict"}. A failed batch never consumes its id. Reject time going backwards with {"error":"time"}.

Each successful batch gets the next contiguous revision starting at 1. Before executing its operations, expire holds whose absolute until time is <= at. Apply ops in sequence. Amount n is an integer number of cents, always within safe integer arithmetic. Fail at the first bad op with {"error":CODE,"index":ZERO_BASED}. Validation order is listed below. Rejection rolls back everything including time, expiry, earlier ops and revision. Empty batches advance time too.

- {op:"deposit",to,n} credits to. All n fields must be positive or fail "amount" first.
- {op:"move",from,to,n} rejects same account ("same"), then insufficient available funds ("funds"). Transfers n.
- {op:"hold",key,from,n,until} rejects active key ("exists"), until <= at ("deadline"), then insufficient available funds. Reserve n on from. Released keys may be reused.
- {op:"capture",key,to,n} rejects missing active hold ("missing"), same account, then n greater than remaining reservation ("excess"). Transfer from that reservation to to. A partial capture keeps the remainder with the original deadline. Delete an exhausted hold.
- {op:"release",key} deletes an active hold or fails "missing".

Success returns {rev,at,rows,holds}. Rows are [name,total,available] for all accounts ever credited through that revision, including zero balances. Available is total minus active reservations. Holds are [key,from,remaining,until]. Sort each array ascending by its first entry using JS string ordering. {read:true} returns current receipt and {read:rev} returns the historical receipt, including revision 0 (both arrays empty, at 0). Return {"error":"revision"} outside the committed range.

Durability contract: DIR/events.ndjson is authoritative. Append exactly one compact JSON line containing the original batch plus LF per new success. Reads, duplicates and failures append nothing. On restart ignore a final unterminated fragment even if valid JSON, discarding it before the next append. Never rewrite committed bytes. Malformed JSON in a complete line is corruption. Return {"error":"corrupt"} for every command without modifying that file. No cache in memory may be required for recovery.
