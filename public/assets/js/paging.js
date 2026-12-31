/* Pure paging arithmetic for the board, kept free of the DOM so it can be
   unit tested. Shared by board.js and tests/unit. */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LB = root.LB || {};
    root.LB.paging = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var ALL = -1;   // "All (scroll)" -- one page holding everyone
  var AUTO = 0;   // fit to the measured height

  /**
   * How many whole rows fit. A partial row is never counted, so no row is
   * ever clipped half-way; at least one row is always shown even when the
   * viewport is shorter than a single row.
   */
  function rowsPerPage(availableHeight, rowHeight, override, totalRows) {
    if (override === ALL) {
      return Math.max(1, totalRows || 1);
    }
    if (override > 0) {
      return override;
    }
    if (!(availableHeight > 0) || !(rowHeight > 0)) {
      return Math.max(1, totalRows || 1);   // cannot measure yet: show what we have
    }
    return Math.max(1, Math.floor(availableHeight / rowHeight));
  }

  function pageCount(totalRows, size) {
    if (!(size > 0)) { return 1; }
    return Math.max(1, Math.ceil((totalRows || 0) / size));
  }

  /** Keeps a page index inside the current range (roster shrank, size changed). */
  function clampPage(page, count) {
    if (!(count > 0)) { return 0; }
    if (page < 0) { return 0; }
    if (page > count - 1) { return count - 1; }
    return page;
  }

  /** Paging wraps in both directions: next from the last page returns to the first. */
  function wrapPage(index, count) {
    if (!(count > 0)) { return 0; }
    return ((index % count) + count) % count;
  }

  function sliceFor(rows, page, size, showAll) {
    if (showAll || !(size > 0)) { return rows.slice(); }
    var start = page * size;
    return rows.slice(start, start + size);
  }

  return {
    ALL: ALL,
    AUTO: AUTO,
    rowsPerPage: rowsPerPage,
    pageCount: pageCount,
    clampPage: clampPage,
    wrapPage: wrapPage,
    sliceFor: sliceFor
  };
});
