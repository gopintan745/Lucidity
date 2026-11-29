# Cloud worker

Consumes versioned job envelopes from BullMQ, leases work with fencing tokens, runs the bounded runtime, persists idempotent events, and exposes heartbeat/health state. Workers must not mount the host or receive full context in queue messages.
