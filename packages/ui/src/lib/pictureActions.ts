import { nativePictureSaveAvailable } from '@/lib/nativePictureSave';
import { getClientPlatform } from '@/lib/platform';

type PictureActionPlan = { download: 'device' | 'link' | null; share: 'native' | 'web' | null };

const EXTENSION_BY_IMAGE_MIME = new Map([['image/png', 'png'], ['image/jpeg', 'jpg'], ['image/gif', 'gif'], ['image/webp', 'webp'], ['image/svg+xml', 'svg'], ['image/heic', 'heic']]);

export const savedPictureName = (filename: string | undefined, type: string): string => {
    const name = filename?.split(/[\\/]/).pop()?.trim() || 'image';
    if (/\.[A-Za-z0-9]{2,5}$/.test(name)) return name;
    return `${name}.${EXTENSION_BY_IMAGE_MIME.get(type) ?? 'png'}`;
};

export const isSvgPicture = (name: string, type: string | undefined): boolean => (
    type === 'image/svg+xml' || /\.svg$/i.test(name)
);

const browserSharesFiles = (): boolean => {
    try {
        return navigator.canShare?.({ files: [new File([], 'picture.png', { type: 'image/png' })] }) === true;
    } catch {
        return false;
    }
};

export const pictureActionPlan = ({ handheld, svg }: { handheld: boolean; svg: boolean }): PictureActionPlan => {
    const platform = getClientPlatform();
    if (platform === 'vscode') return { download: null, share: null };
    if (platform === 'ios' || platform === 'android') {
        return { download: !svg && nativePictureSaveAvailable() ? 'device' : null, share: 'native' };
    }
    if (!handheld) return { download: 'link', share: null };
    return { download: 'link', share: browserSharesFiles() ? 'web' : null };
};
