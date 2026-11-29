# SQL lineage trust boundary

Basira's SQL lineage is a bounded, schema-aware dependency analysis. It is not a
general SQL proof system and does not establish that a join is cardinality-safe
or that a query's results are analytically correct.

When the resolver can bind a query to the supplied schemas, lineage records
canonical table/column references, including value, condition, and row-filter
dependencies where supported. For joins, CTEs, subqueries, set operations, and
window expressions that cannot be resolved completely, lineage is marked
partial. In that case the system suppresses lexical guesses instead of
attributing a same-named column to the active table; confidence is low and the
record includes a warning.

Consumers must treat `complete` as complete only within the parser's supported
SQL subset and supplied schema snapshot. A partial or unsupported record must
not be used to claim verified metric alignment or full data provenance. Join
cardinality and row multiplication require separate diagnostics.
