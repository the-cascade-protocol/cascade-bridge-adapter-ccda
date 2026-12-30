//! The narrative as lines that keep a table's rows: one line for each row, a tab between its
//! cells.

use crate::entry::descendants;
use crate::naming::attribute;
use crate::narrative::{lines, BREAKS};
use crate::section::{children, Child};
use crate::SPACE;
use serde_json::Value;

/// The most columns a `colspan` reaches, HTML's own bound on it.
const WIDEST: usize = 1000;

/// An element's text as `lines` gives it, but for the rows of its tables, each a line as
/// `Columns::row` writes it.
pub(crate) fn lines_with_rows(element: &Value) -> String {
    let mut passage = Passage::default();
    passage.read(element);
    passage.end_line();
    passage.lines.join("\n")
}

/// Whether a table's row stands under an element.
pub(crate) fn holds_rows(element: &Value) -> bool {
    descendants("", element)
        .iter()
        .any(|(name, _)| *name == "tr")
}

#[derive(Default)]
struct Passage {
    lines: Vec<String>,
    /// The text since the last break, as written.
    open: String,
}

impl Passage {
    fn read(&mut self, element: &Value) {
        let mut columns = Columns::default();
        for child in children(element) {
            match child {
                Child::Run(run) => self.open.push_str(run),
                Child::Element("tr", row) => {
                    self.end_line();
                    self.keep(columns.row(row));
                }
                Child::Element(name, held) => {
                    let breaking = BREAKS.contains(&name);
                    if breaking {
                        self.end_line();
                    }
                    self.read(held);
                    if breaking {
                        self.end_line();
                    }
                }
            }
        }
    }

    fn end_line(&mut self) {
        self.keep(on_one_line(&self.open));
        self.open.clear();
    }

    /// Adds a line, unless it is empty.
    fn keep(&mut self, line: String) {
        if !line.is_empty() {
            self.lines.push(line);
        }
    }
}

/// A text with its runs of white space one space and its edges trimmed.
fn on_one_line(text: &str) -> String {
    let words: Vec<&str> = text.split(SPACE).filter(|word| !word.is_empty()).collect();
    words.join(" ")
}

/// How many columns or rows a cell's attribute says it spans: one where it says no
/// number above zero.
fn span(cell: &Value, name: &str) -> usize {
    attribute(cell, name)
        .and_then(|written| written.trim_matches(SPACE).parse().ok())
        .map_or(1, |span: usize| span.max(1))
}

/// The columns of a table's `thead`, `tbody` or `tfoot`, its rows read in order: over how many
/// of the rows still to come a cell above reaches, for each column.
#[derive(Default)]
pub(crate) struct Columns(Vec<usize>);

impl Columns {
    /// A row as one line: the text of each cell on one line, and a tab for each column between
    /// one cell and the next, as [HTML's `innerText`][text] separates cells. An empty cell keeps
    /// its place, and a cell's column is the one [HTML's table model][model] gives it by the
    /// `colspan` and `rowspan` before it, so a value stays under its header.
    ///
    /// Text in the row and in no cell is a cell of its own. A row with no text is empty, and a
    /// row that holds a table is that table's rows, and a line for each other cell.
    ///
    /// [text]: https://html.spec.whatwg.org/multipage/dom.html#rendered-text-collection-steps
    /// [model]: https://html.spec.whatwg.org/multipage/tables.html#forming-a-table
    pub(crate) fn row(&mut self, row: &Value) -> String {
        let mut below: Vec<usize> = self.0.iter().map(|rows| rows.saturating_sub(1)).collect();
        let (mut line, mut written, mut column) = (String::new(), 0, 0);
        for child in children(row) {
            let (text, across, down) = match child {
                Child::Run(run) if run.trim_matches(SPACE).is_empty() => continue,
                Child::Run(run) => (on_one_line(run), 1, 1),
                Child::Element(_, cell) => (
                    lines(cell).replace('\n', " "),
                    span(cell, "@colspan"),
                    span(cell, "@rowspan"),
                ),
            };
            while self.0.get(column).is_some_and(|rows| *rows > 0) {
                column += 1;
            }
            line.extend(std::iter::repeat_n('\t', column - written));
            line.push_str(&text);
            written = column;
            let next = column + across.min(WIDEST.saturating_sub(column)).max(1);
            below.resize(below.len().max(next), 0);
            below[column..next].fill(down - 1);
            column = next;
        }
        self.0 = below;
        // A row that holds a table takes its place among the rows as any other does.
        if holds_rows(row) {
            return lines_with_rows(row);
        }
        if line.trim_matches('\t').is_empty() {
            line.clear();
        }
        line
    }
}
