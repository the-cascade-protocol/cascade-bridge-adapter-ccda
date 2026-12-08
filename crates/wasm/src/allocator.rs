//! Memory asked of the host 16 MiB at a time. Left to itself the allocator asks for a little at
//! each step, and a first conversion of a large document spends most of its time asking.

#[cfg(target_feature = "atomics")]
compile_error!(
    "the global allocator is shared without a lock, which is sound only while wasm32 runs one thread: build without the atomics target feature"
);

use core::alloc::{GlobalAlloc, Layout};
use core::cell::UnsafeCell;
use dlmalloc::Dlmalloc;

const GROWTH_AT_LEAST: usize = 16 * 1024 * 1024;

struct GrowingInLargeSteps(UnsafeCell<Dlmalloc>);

unsafe impl Sync for GrowingInLargeSteps {}

#[global_allocator]
static ALLOCATOR: GrowingInLargeSteps = GrowingInLargeSteps(UnsafeCell::new(
    const {
        let mut dlmalloc = Dlmalloc::new();
        assert!(dlmalloc.set_granularity(GROWTH_AT_LEAST));
        dlmalloc
    },
));

unsafe impl GlobalAlloc for GrowingInLargeSteps {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        (*self.0.get()).malloc(layout.size(), layout.align())
    }

    unsafe fn alloc_zeroed(&self, layout: Layout) -> *mut u8 {
        (*self.0.get()).calloc(layout.size(), layout.align())
    }

    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        (*self.0.get()).free(ptr, layout.size(), layout.align())
    }

    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        (*self.0.get()).realloc(ptr, layout.size(), layout.align(), new_size)
    }
}
