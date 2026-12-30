Database normalization

Normalization splits tables so that each fact is stored only once. Without it, changing one fact means changing many rows, and forgetting one of them leaves the data contradicting itself.

A table is in first normal form when every cell holds a single value.
A table is in second normal form when it is in first normal form and no column depends on only a part of the key.
A table is in third normal form when it is in second normal form and no column depends on another column that is not a key.

Example: a table of orders holds the customer's id, name and city. The city depends on the customer and not on the order, so it belongs in a table of customers.

Denormalization stores some facts twice on purpose. Reading gets faster because fewer tables have to be joined, but every write has more work to do.
