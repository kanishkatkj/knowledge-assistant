Transactions and indexes

A transaction is a group of changes that succeeds or fails as a whole. The classic example is moving money: taking it from one account and adding it to the other must both happen, or neither.

Atomicity means that a transaction happens completely or not at all.
Consistency means that a transaction moves the database from one valid state to another.
Isolation means that transactions running at the same time don't see each other's half-finished work.
Durability means that a saved change survives a crash, usually because it was written to a log on disk first.

An index is a sorted copy of one or more columns, usually kept in a B-tree. It lets the database find a row without reading the whole table.
Every index makes writing slower, because each insert has to update the index too.
An index on a column with only a few different values rarely helps, since the database still has to read most of the table.
