'use strict';

/**
 * Coalesce requests for a synchronous writer. The maximum wait belongs to the
 * first request in a batch, so continuous input cannot keep delaying a save.
 */
function createSaveScheduler({ write, delayMs = 180, maxWaitMs = 1000 }) {
  let debounceTimer = null;
  let maximumTimer = null;
  let pending = null;
  let dirty = false;

  function flush() {
    clearTimeout(debounceTimer);
    clearTimeout(maximumTimer);
    debounceTimer = null;
    maximumTimer = null;
    if (!dirty) return;

    const batch = pending;
    pending = null;
    dirty = false;
    try {
      write();
      batch?.resolve();
    } catch (error) {
      // Reject this batch, but retain unsaved work for the next request or an
      // explicit exit flush. Do not create an automatic failure/retry loop.
      dirty = true;
      batch?.reject(error);
    }
  }

  function schedule() {
    dirty = true;
    if (!pending) {
      let resolve;
      let reject;
      const promise = new Promise((onResolve, onReject) => {
        resolve = onResolve;
        reject = onReject;
      });
      pending = { promise, resolve, reject };
      maximumTimer = setTimeout(flush, maxWaitMs);
    }
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(flush, delayMs);
    return pending.promise;
  }

  return { schedule, flush };
}

module.exports = { createSaveScheduler };
