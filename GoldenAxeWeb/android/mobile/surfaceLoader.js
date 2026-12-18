import { Ktx2Loader } from './ktx2Loader.js';

/** In place of src/surfaceLoader.js: the same pictures, packed for a phone's graphics chip. */
export function loadSurface(path) {
    return new Ktx2Loader().loadAsync(`${path}.ktx2`);
}
