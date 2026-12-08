//! Converts one C-CDA document from the command line.

use cascade_adapter_ccda::Ccda;
use std::process::ExitCode;

/// The document becomes a tree of many small pieces; this allocator makes and frees them in
/// about half the time of the system's.
#[global_allocator]
static ALLOCATOR: mimalloc::MiMalloc = mimalloc::MiMalloc;

fn main() -> ExitCode {
    cascade_convert::cli::main::<Ccda>()
}
