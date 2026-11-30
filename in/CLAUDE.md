# in — Agent Context

The mapping: the queries a Bridge runs over each record, which the crate lists by role.

## A name's text is the vocabulary's rule body, copied

Each naming rule body in `sparql/` (a `CONCAT` starting with the rule's namespace UUID and IRI) is the body
of that rule's `.rq` in cascade-vocabulary's `tests/vectors/naming/`, byte for byte but for the expression put
in place of each `?inputN` and the line breaks. A body is pasted from there, never retyped.
