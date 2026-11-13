# Data reads

A read is a network request, an IPC call, or a database query. Each one has a fixed cost
on a phone, so the count matters as much as the size.

## What to look for in a recording

* the same read with identical arguments more than once in one screen change
* a read on every navigation that returns the same data
* reads in sequence when none needs the result of the one before
* the same resource read twice at two depths or page sizes
* a response far larger than what the screen shows
* many small calls of one kind at startup

## Causes and fixes

**One component for each list item, and each one reads.** Fix it in the read layer: let
callers with equal parameters share a call that is in progress. A caller joins a running
call only when the call started in the same task, or after the data change that the
caller reads for. Callers that share a call get the same object, so make sharing an
option for reads whose callers do not change the result. In the test, make the loader
resolve after a timer, or it finishes before the second caller arrives.

**A read each time a view becomes active.** Key the read on its real parameters and read
again only when the data changes: observe the tables it reads, or let the write path
update the cache.

**Two code paths start the same read**, for example creation code and a watcher. Decide
which one owns the read. Test enabled at creation, enabled later, and disabled then
enabled again.

**Some callers skip the request cache.** Search for every caller of the data function.

**A handle requested more than once.** Keep one handle for each database or connection
in the object that owns it. Make a new one when the resource is replaced.

**The whole set loaded to keep a part.** Filter in the query. Time the whole call on the
device, not the query on a desktop. Building and converting rows can cost far more than
the query.

**Reads in sequence.** Start every read that depends only on the route at once, through
the request cache. Do not start a read for every view that only some views need.

**No limit.** Pass the count the screen shows.

## Indexes

An index speeds up a read, slows each write, and changes a schema that other code may
own. Report the query plan and the measured gain, and let the owner decide.
