/**
 * Asset downloads over the local server occasionally fail part-way (the connection is
 * dropped under load and the browser reports "Failed to fetch"). One dropped file should
 * not sink a whole chapter, so loads go through here and are tried again after a pause.
 *
 * @param {() => Promise<T>} load starts the download; called again for each attempt
 * @param {number} [tries] attempts in all
 * @returns {Promise<T>}
 * @template T
 */
export async function withRetry(load, tries = 4) {
    let lastErr;
    for (let attempt = 0; attempt < tries; attempt++) {
        try {
            return await load();
        } catch (err) {
            lastErr = err;
            // The server answered (404 and the like): asking again will not change that.
            if (err && err.response) break;
            if (attempt < tries - 1) await new Promise((r) => setTimeout(r, 350 * (attempt + 1) * (attempt + 1)));
        }
    }
    throw lastErr;
}
