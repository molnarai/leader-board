/* Paging arithmetic (DESIGN.md 6.1.1). Run: node tests/unit/test_paging.js */
'use strict';

var paging = require('../../public/assets/js/paging.js');

var passed = 0, failed = 0;

function group(name) { console.log('\n  ' + name); }
function same(expected, actual, what) {
  var ok = JSON.stringify(expected) === JSON.stringify(actual);
  if (ok) { passed++; console.log('    \u001b[32mPASS\u001b[0m ' + what); }
  else {
    failed++;
    console.log('    \u001b[31mFAIL\u001b[0m ' + what);
    console.log('         expected: ' + JSON.stringify(expected));
    console.log('         actual:   ' + JSON.stringify(actual));
  }
}
function ok(cond, what) { same(true, !!cond, what); }

group('rowsPerPage: auto-fit never clips a row');

// A matrix of viewport heights against row heights at several board scales.
[
  { available: 900, rowHeight: 44,  expect: 20 },
  { available: 900, rowHeight: 60,  expect: 15 },
  { available: 900, rowHeight: 88,  expect: 10 },   // scale 2.0 on the same screen
  { available: 640, rowHeight: 44,  expect: 14 },
  { available: 1200, rowHeight: 35, expect: 34 },   // scale 0.8
  { available: 100, rowHeight: 44,  expect: 2 }
].forEach(function (c) {
  var n = paging.rowsPerPage(c.available, c.rowHeight, paging.AUTO, 300);
  same(c.expect, n, c.available + 'px / ' + c.rowHeight + 'px row = ' + c.expect + ' rows');
  ok(n * c.rowHeight <= c.available, '  ... and ' + n + ' rows fit without clipping');
});

same(1, paging.rowsPerPage(30, 44, paging.AUTO, 50), 'a viewport shorter than one row still shows one');
same(1, paging.rowsPerPage(900, 0, paging.AUTO, 1), 'an unmeasurable row height falls back to the roster');
same(12, paging.rowsPerPage(0, 0, paging.AUTO, 12), 'before the first measurement, everyone is on one page');

group('rowsPerPage: manual override');

same(15, paging.rowsPerPage(900, 44, 15, 300), 'a chosen size wins over the measurement');
same(30, paging.rowsPerPage(200, 44, 30, 300), 'a chosen size larger than fits is honoured (the page scrolls)');
same(120, paging.rowsPerPage(900, 44, paging.ALL, 120), '"All" puts every participant on one page');
same(1, paging.rowsPerPage(900, 44, paging.ALL, 0), '"All" with an empty roster still has one page');

group('pageCount');

same(1, paging.pageCount(0, 20), 'an empty roster is one page');
same(1, paging.pageCount(20, 20), 'an exactly-full page is one page');
same(2, paging.pageCount(21, 20), 'one row over spills onto a second page');
same(6, paging.pageCount(120, 20), '120 rows at 20 per page is 6 pages');
same(1, paging.pageCount(120, 0), 'a zero page size collapses to one page');

group('clampPage: the roster can shrink under the presenter');

same(2, paging.clampPage(5, 3), 'a page past the end clamps to the last page');
same(0, paging.clampPage(-2, 3), 'a negative page clamps to the first');
same(1, paging.clampPage(1, 3), 'a valid page is preserved across an update');
same(0, paging.clampPage(3, 1), 'when everyone fits on one page, that is page 1');
same(0, paging.clampPage(2, 0), 'no pages at all means page 1');

group('wrapPage: paging wraps in both directions');

same(0, paging.wrapPage(4, 4), 'next from the last page returns to the first');
same(3, paging.wrapPage(-1, 4), 'previous from the first page goes to the last');
same(2, paging.wrapPage(2, 4), 'an in-range page is unchanged');
same(0, paging.wrapPage(7, 1), 'with a single page, every move stays on it');

group('sliceFor');

var rows = [];
for (var i = 1; i <= 25; i++) { rows.push(i); }

same([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], paging.sliceFor(rows, 0, 10, false), 'page 1 holds rows 1-10');
same([11, 12, 13, 14, 15, 16, 17, 18, 19, 20], paging.sliceFor(rows, 1, 10, false), 'page 2 holds rows 11-20');
same([21, 22, 23, 24, 25], paging.sliceFor(rows, 2, 10, false), 'the last page holds the remainder');
same(25, paging.sliceFor(rows, 0, 10, true).length, '"All" shows every row');
same([], paging.sliceFor(rows, 9, 10, false), 'a page past the end is empty rather than an error');

// Ranks stay global: page 2 starts at rank 11, not rank 1.
same(11, paging.sliceFor(rows, 1, 10, false)[0], 'page 2 starts where page 1 ended (global ranks)');

console.log('\n  ' + (passed + failed) + ' checks, ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed === 0 ? 0 : 1);
