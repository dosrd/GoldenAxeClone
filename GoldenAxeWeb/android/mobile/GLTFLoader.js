import { GLTFLoader as Plain } from '../vendor/three/addons/loaders/GLTFLoader.js';
import { Ktx2Loader } from './ktx2Loader.js';

/** In place of Three.js's own GLTFLoader: the same, and it can read the packed pictures in the phone's models. */
export class GLTFLoader extends Plain {
    constructor(manager) {
        super(manager);
        this.setKTX2Loader(new Ktx2Loader(manager));
    }
}
