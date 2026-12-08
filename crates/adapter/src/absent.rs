//! Why a value is absent: a `nullFlavor`, and the node that carries its reason.

use crate::coded::code_key;
use crate::naming::attribute;
use crate::{GAPS, NULL_FLAVORS};
use cascade_convert::term;
use cascade_convert::{Ctx, Object, Out, Subject};
use serde_json::Value;

/// What stands after the `#` of a predicate.
pub(crate) fn local(predicate: &str) -> &str {
    predicate.rsplit('#').next().unwrap_or(predicate)
}

/// What an element's `nullFlavor` says of the property it would have stated.
///
/// A nullFlavor that is a code of HL7's NullFlavor, on an element that does not state its value,
/// is the reason the property's value is absent. One that is no such code is reported at the
/// record, holding it as written, whether or not the element states a value.
pub(crate) fn null_flavor<'t>(
    element: &Value,
    states_value: bool,
    predicate: &'t str,
    ctx: &Ctx,
    out: &mut Out<'_, 't>,
) {
    let Some(flavor) = attribute(element, "@nullFlavor") else {
        return;
    };
    match ctx.codes.mapped(NULL_FLAVORS, &code_key(flavor)) {
        Some(_) if states_value => {}
        Some(reason) => write_absent(predicate, reason, out),
        None => out.refuse(
            &format!("{GAPS}nullFlavorNotListed"),
            "",
            Some(term::text(flavor)),
        ),
    }
}

/// Why a property has no value: a node of the version that names the property and holds the
/// reason's code.
pub(crate) fn write_absent<'t>(predicate: &'t str, reason: &str, out: &mut Out<'_, 't>) {
    let node = format!("absent-{}", local(predicate));
    out.write_on(
        Subject::Version,
        cascade!("valueAbsentForReason"),
        Object::Node(node.clone()),
    );
    out.write_on(
        Subject::Node(node.clone()),
        cascade!("absentValueProperty"),
        term::iri(predicate),
    );
    out.write_on(
        Subject::Node(node),
        cascade!("absentReasonCode"),
        term::iri(reason),
    );
}
