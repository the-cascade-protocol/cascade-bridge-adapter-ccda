//! The header's times: when the document was made, and the period of care it is about.

use crate::entry::{along, Statements};
use crate::naming::attribute;
use crate::time::read_time;
use cascade_convert::{term, Ctx, Make, Out, Params, Reads, Rule, Subject};
use serde_json::Value;

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "document-times" => DocumentTimes::make,
        _ => return None,
    })
}

const CREATED: &str = "http://purl.org/dc/terms/created";
const SERVICE_PERIOD_START: &str = cascade!("documentServicePeriodStart");
const SERVICE_PERIOD_END: &str = cascade!("documentServicePeriodEnd");

/// The places of the header's children that `document-times` reads, each a path of names from
/// the child: the document's `effectiveTime` states when it was made, and the `low` and `high`
/// of a service event's `effectiveTime` the period it is about. What else those children state
/// is not carried.
pub(crate) const READ_IN_PART: [(&str, &[&str]); 2] = [
    ("effectiveTime", &["@value"]),
    (
        "documentationOf",
        &[
            "serviceEvent/effectiveTime/low/@value",
            "serviceEvent/effectiveTime/high/@value",
        ],
    ),
];

/// **document-times.** What the document's header says of its own times, written on the
/// document, once, by the document's first record.
///
/// `ClinicalDocument/effectiveTime` is `dct:created`, "the document creation time" (C-CDA R2.1);
/// the `low` and the `high` of `documentationOf/serviceEvent/effectiveTime`, the time of "the
/// provision of care summarized in the document", are the document's service period start and
/// end. Each is typed by the precision it is written to. A value that is no time is reported at
/// it, holding it; a second time for what the document holds once is reported at it; a `high`
/// or a `low` with no value, or a nullFlavor, writes nothing.
///
/// The document has no node to say that a time was padded to the second: a time written short
/// of it is reported, holding it as written.
struct DocumentTimes;

impl DocumentTimes {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(DocumentTimes))
    }
}

impl Rule for DocumentTimes {
    fn reads(&self) -> Reads<'_> {
        Reads::Nothing
    }

    fn apply<'t>(&'t self, _: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let first = ctx.index.kept::<Statements>().is_some_and(|statements| {
            statements.first.as_deref() == Some(ctx.record.step.as_str())
        });
        if !first {
            return;
        }
        let header = ctx.record.envelope;
        carry(CREATED, along(header, &["effectiveTime"]), false, out);
        // The period's start and end are of one event, the first: another's times are reported.
        for (at, (step, event)) in along(header, &["documentationOf", "serviceEvent"])
            .into_iter()
            .enumerate()
        {
            let bound = |name| {
                along(event, &["effectiveTime", name])
                    .into_iter()
                    .map(|(within, time)| (format!("{step}{within}"), time))
                    .collect()
            };
            carry(SERVICE_PERIOD_START, bound("low"), at > 0, out);
            carry(SERVICE_PERIOD_END, bound("high"), at > 0, out);
        }
    }
}

/// Writes the first of some times of the header that is a time on the document, as `predicate`.
/// `already` says the document's time has been written from another event: each is reported instead.
fn carry<'t>(
    predicate: &'t str,
    times: Vec<(String, &Value)>,
    already: bool,
    out: &mut Out<'_, 't>,
) {
    let mut carried = already;
    for (step, time) in times {
        let Some(written) = attribute(time, "@value") else {
            continue;
        };
        let held = Some(term::text(written));
        match read_time(written) {
            None => out.refuse_beside(out.gap("time-not-read"), &format!("{step}/@value"), held),
            Some(_) if carried => out.refuse_beside(out.gap("only-first"), &step, held),
            Some((read, padded)) => {
                out.write_on(Subject::Document, predicate, read);
                if padded {
                    out.refuse_beside(out.gap("time-padded"), &format!("{step}/@value"), held);
                }
                carried = true;
            }
        }
    }
}
