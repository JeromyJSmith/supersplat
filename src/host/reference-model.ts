import { Asset, ContainerResource, Entity, Mat4, Quat } from 'playcanvas';

import type { Scene } from '../scene';

// The reference is a render entity only. The editor's selection, undo, project
// serializer and gaussian exporters all operate on Splat elements.
class ReferenceModel {
    private active: { entity: Entity, asset: Asset } | null = null;
    private generation = 0;

    constructor(private scene: Scene) {}

    private dispose() {
        if (this.active) {
            this.active.entity.destroy();
            this.active.asset.unload();
            this.scene.app.assets.remove(this.active.asset);
            this.active = null;
            this.scene.forceRender = true;
        }
    }

    clear() {
        ++this.generation;
        this.dispose();
    }

    async set(url: unknown, matrix: unknown) {
        if (url === null) {
            this.clear();
            return;
        }
        if (typeof url !== 'string' || !url || !Array.isArray(matrix) ||
            matrix.length !== 16 || !matrix.every(Number.isFinite)) {
            throw new Error('Expected a GLB URL and 16 finite column-major transform components');
        }

        const transform = new Mat4().set(matrix);
        const scale = transform.getScale();
        const rotation = new Quat().setFromMat4(transform);
        const translation = transform.getTranslation();
        scale.x *= transform.scaleSign;
        const trs = new Mat4().setTRS(translation, rotation, scale);
        if (!scale.x || !scale.y || !scale.z ||
            !trs.data.every((v, i) => Math.abs(v - matrix[i]) <= 1e-5 * Math.max(1, Math.abs(v)))) {
            throw new Error('The model transform must contain translation, rotation and non-zero scale');
        }

        const generation = ++this.generation;
        const assets = this.scene.app.assets;
        // Use a unique blob URL to keep a replacement load independent of the
        // registry's URL cache and its predecessor's asset lifetime.
        const response = await fetch(url);
        if (!response.ok) throw new Error(`Reference GLB returned ${response.status}`);
        const blobUrl = URL.createObjectURL(await response.blob());
        const asset = new Asset('Design reference', 'container', { url: blobUrl, filename: 'reference.glb' });
        const entity = new Entity('Design reference', this.scene.app);
        try {
            await new Promise<void>((resolve, reject) => {
                asset.once('load', resolve);
                asset.once('error', reject);
                assets.add(asset);
                assets.load(asset);
            });
            if (generation !== this.generation) throw new Error('Reference request superseded');
            const container = asset.resource as ContainerResource;
            entity.addChild(container.instantiateRenderEntity({ layers: [this.scene.worldLayer.id] }));
            entity.setLocalPosition(translation);
            entity.setLocalRotation(rotation);
            entity.setLocalScale(scale);

            // The splat editor normally renders unlit radiance only. Illuminate
            // the reference for editing; daylight matching belongs to presentation.
            const light = new Entity('Reference light', this.scene.app);
            light.addComponent('light', { type: 'directional', layers: [this.scene.worldLayer.id], intensity: 1.8 });
            entity.addChild(light);
            this.scene.app.root.addChild(entity);
            light.setEulerAngles(45, 35, 0);
            this.dispose();
            this.active = { entity, asset };
            this.scene.forceRender = true;
        } catch (error) {
            entity.destroy();
            asset.unload();
            assets.remove(asset);
            throw error;
        } finally {
            URL.revokeObjectURL(blobUrl);
        }
    }
}

export { ReferenceModel };
