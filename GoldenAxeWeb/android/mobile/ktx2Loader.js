import * as THREE from 'three';

/**
 * Loads the packed pictures made by tools/ktx2.mjs: KTX2 files holding ETC2 with all their smaller sizes. They go to
 * the graphics chip as they are, so there is nothing to unpack, and they take an eighth of the memory.
 * It reads what that tool writes, not every KTX2 file there is.
 */
const FORMATS = {
    147: [THREE.RGB_ETC2_Format, THREE.NoColorSpace],
    148: [THREE.RGB_ETC2_Format, THREE.SRGBColorSpace],
    151: [THREE.RGBA_ETC2_EAC_Format, THREE.NoColorSpace],
    152: [THREE.RGBA_ETC2_EAC_Format, THREE.SRGBColorSpace],
};

export function readKtx2(buffer) {
    const view = new DataView(buffer);
    const word = (i) => view.getUint32(12 + i * 4, true);
    const known = view.getUint32(0, true) === 0x58544BAB && FORMATS[word(0)];
    if (!known || word(8) !== 0) throw new Error('Not a picture from tools/ktx2.mjs');
    const [width, height, count] = [word(2), word(3), word(7)];
    const sizes = [];
    for (let i = 0; i < count; i++) {
        const from = Number(view.getBigUint64(80 + i * 24, true)), length = Number(view.getBigUint64(88 + i * 24, true));
        sizes.push({ data: new Uint8Array(buffer, from, length), width: Math.max(1, width >> i), height: Math.max(1, height >> i) });
    }
    const texture = new THREE.CompressedTexture(sizes, width, height, known[0]);
    texture.colorSpace = known[1];
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    return texture;
}

export class Ktx2Loader extends THREE.Loader {
    load(url, onLoad, onProgress, onError) {
        const file = new THREE.FileLoader(this.manager);
        file.setResponseType('arraybuffer');
        file.setPath(this.path);
        file.setRequestHeader(this.requestHeader);
        file.setWithCredentials(this.withCredentials);
        file.load(url, (buffer) => {
            try { onLoad(readKtx2(buffer)); } catch (err) { if (onError) onError(err); else console.error(err); }
        }, onProgress, onError);
    }
}
