import { afterAll, expect, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { installDom } from '../engine/native/testing/dom';

const dom = installDom();
const { I18nProvider } = await import('@/lib/i18n');
const { default: ToolOutputDialog } = await import('./ToolOutputDialog');
const { KeepAlive } = await import('@/components/ui/KeepAlive');
const { useUIStore } = await import('@/stores/useUIStore');
const { AssetTooLargeError } = await import('@/lib/runtime-asset');

afterAll(() => dom.restore());

const badge = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jGfQAAAAASUVORK5CYII=';

test('a small image keeps its natural size under a title row as wide as the card, and only a completed click beside it dismisses', async () => {
    dom.window.happyDOM.setViewport({ width: 1407, height: 900 });
    const measure = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function boundingRect(this: HTMLElement) {
        return this.hasAttribute('data-image-area') ? new DOMRect(0, 0, 1407, 900) : measure.call(this);
    };
    try {
        const openChanges: boolean[] = [];
        const onOpenChange = (open: boolean) => { openChanges.push(open); };
        const host = document.createElement('div');
        document.body.append(host);
        const root = createRoot(host);
        const popup = { open: true, title: 'build-passing.png', content: '', image: { url: badge, filename: 'build-passing.png', mimeType: 'image/png' } };

        await act(async () => {
            root.render(
                <I18nProvider>
                    <ToolOutputDialog popup={popup} onOpenChange={onOpenChange} isMobile={false} />
                </I18nProvider>,
            );
        });

        const img = document.querySelector('[data-image-frame] img');
        if (!img) throw new Error('Missing preview image');
        Object.defineProperty(img, 'naturalWidth', { value: 88 });
        Object.defineProperty(img, 'naturalHeight', { value: 24 });
        await act(async () => { img.dispatchEvent(new Event('load')); });

        const picture = document.querySelector('[data-image-frame] img')?.parentElement;
        const frame = document.querySelector('[data-image-frame]');
        const titleRow = document.querySelector('[data-image-title-row]');
        const column = titleRow?.parentElement;
        const area = document.querySelector('[data-image-area]');
        if (!(picture instanceof HTMLElement) || !(frame instanceof HTMLElement) || !(titleRow instanceof HTMLElement) || !(column instanceof HTMLElement) || !(area instanceof HTMLElement)) {
            throw new Error('Missing preview layout');
        }

        expect(picture.style.width).toBe('88px');
        expect(picture.style.height).toBe('24px');
        expect(picture.style.transform).toContain('scale(1)');
        expect(frame.style.width).toBe('88px');
        expect(Number.parseFloat(column.style.width)).toBeGreaterThan(88);
        expect([...titleRow.querySelectorAll('button')].map((button) => button.getAttribute('aria-label'))).toEqual([
            'Zoom out', 'Show the image at its actual size', 'Zoom in', 'Fit the image to the panel', 'Download image', 'Close image preview',
        ]);

        const press = (target: Element, type: 'pointerdown' | 'pointerup') => target.dispatchEvent(
            new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, pointerType: 'mouse', clientX: 10, clientY: 10 }),
        );
        await act(async () => { press(titleRow, 'pointerdown'); press(titleRow, 'pointerup'); });
        expect(openChanges).toEqual([]);

        await act(async () => { area.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); press(area, 'pointerdown'); });
        expect(openChanges).toEqual([]);
        await act(async () => { press(area, 'pointerup'); });
        expect(openChanges).toEqual([false]);

        await act(async () => { root.unmount(); });
        host.remove();
    } finally {
        HTMLElement.prototype.getBoundingClientRect = measure;
    }
});

test('an image preview open in a session the user leaves is hidden with it and returns with it', async () => {
    // Issue 8370: the preview stayed over the next session, and Escape no longer closed it.
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const popup = { open: true, title: 'build-passing.png', content: '', image: { url: badge, filename: 'build-passing.png', mimeType: 'image/png' } };
    const show = (session: string) => act(async () => {
        root.render(
            <I18nProvider>
                <KeepAlive cacheKey={session} capacity={2}>
                    {session === 'pictures' ? <ToolOutputDialog popup={popup} onOpenChange={() => {}} isMobile={false} /> : null}
                </KeepAlive>
            </I18nProvider>,
        );
    });
    const hidden = () => Boolean(document.querySelector('body img')?.closest('[hidden]'));

    await show('pictures');
    expect(document.querySelector('body img')).not.toBeNull();
    expect(hidden()).toBe(false);
    expect(useUIStore.getState().isImagePreviewOpen).toBe(true);
    // The flag stops Esc from stopping the agent and typing from reaching the composer.
    await show('other');
    expect(hidden()).toBe(true);
    expect(useUIStore.getState().isImagePreviewOpen).toBe(false);
    await show('pictures');
    expect(hidden()).toBe(false);
    expect(useUIStore.getState().isImagePreviewOpen).toBe(true);

    await act(async () => { root.unmount(); });
    host.remove();
});

test('a picture served with an access key never puts the key in any picture address, also while its bytes load', async () => {
    dom.window.happyDOM.setViewport({ width: 1407, height: 900 });
    const sources: string[] = [];
    const setAttribute = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function recordSource(this: Element, name: string, value: string) {
        if (name === 'src') sources.push(value);
        setAttribute.call(this, name, value);
    };
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
        const keyed = 'https://openchamber.test/api/fs/raw?path=%2Fshot.png&outsideFileGrant=GRANT&oc_url_token=SECRET';
        const bytes = new Blob([Uint8Array.from(atob(badge.split(',')[1] ?? ''), (char) => char.charCodeAt(0))], { type: 'image/png' });
        const pending: Array<(blob: Blob) => void> = [];
        const picture = { url: keyed, filename: 'shot.png', protected: true, load: () => new Promise<Blob>((resolve) => { pending.push(resolve); }) };
        const popup = { open: true, title: 'shot.png', content: '', image: { ...picture, gallery: [picture, { ...picture, filename: 'second.png' }], index: 0 } };

        await act(async () => {
            root.render(
                <I18nProvider>
                    <ToolOutputDialog popup={popup} onOpenChange={() => {}} isMobile={false} />
                </I18nProvider>,
            );
        });
        await act(async () => { await Promise.resolve(); });

        expect(pending.length).toBeGreaterThan(0);
        const shownWhileLoading = [...document.querySelectorAll('img')].map((image) => image.getAttribute('src') ?? '');
        expect(shownWhileLoading.some((source) => source.includes('SECRET'))).toBe(false);

        await act(async () => { for (const resolve of pending) resolve(bytes); });
        await act(async () => { await Promise.resolve(); });

        expect(document.querySelector('[data-image-frame] img')?.getAttribute('src')?.startsWith('blob:')).toBe(true);
        expect(sources.length).toBeGreaterThan(0);
        for (const source of sources) {
            expect(source).not.toContain('SECRET');
            expect(source).not.toContain('GRANT');
        }
    } finally {
        Element.prototype.setAttribute = setAttribute;
        await act(async () => { root.unmount(); });
        host.remove();
    }
});

test('a protected picture over the preview limit says it is too large instead of offering a Retry that fails again', async () => {
    dom.window.happyDOM.setViewport({ width: 1407, height: 900 });
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const picture = {
        url: 'https://openchamber.test/api/fs/raw?path=%2Fhuge.png', filename: 'huge.png', protected: true,
        load: () => Promise.reject(new AssetTooLargeError()),
    };
    const popup = { open: true, title: 'huge.png', content: '', image: { ...picture, gallery: [picture], index: 0 } };

    try {
        await act(async () => {
            root.render(
                <I18nProvider>
                    <ToolOutputDialog popup={popup} onOpenChange={() => {}} isMobile={false} />
                </I18nProvider>,
            );
        });
        await act(async () => { await Promise.resolve(); });

        const text = document.querySelector('[data-image-viewer]')?.textContent ?? '';
        expect(text).toContain('This picture is too large to preview');
        expect([...document.querySelectorAll('button')].some((button) => button.textContent?.includes('Retry'))).toBe(false);
    } finally {
        await act(async () => { root.unmount(); });
        host.remove();
    }
});

test('keys pressed while the viewer is open stay with the viewer: Escape closes it and never reaches the page', async () => {
    dom.window.happyDOM.setViewport({ width: 1407, height: 900 });
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const openChanges: boolean[] = [];
    const pageKeys: string[] = [];
    const onPageKey = (event: KeyboardEvent) => { pageKeys.push(event.key); };
    window.addEventListener('keydown', onPageKey);
    const popup = { open: true, title: 'build-passing.png', content: '', image: { url: badge, filename: 'build-passing.png', mimeType: 'image/png' } };

    await act(async () => {
        root.render(
            <I18nProvider>
                <ToolOutputDialog popup={popup} onOpenChange={(open) => { openChanges.push(open); }} isMobile={false} />
            </I18nProvider>,
        );
    });

    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.getAttribute('aria-label')).toBe('build-passing.png');
    const target = document.activeElement instanceof HTMLElement && dialog?.contains(document.activeElement) ? document.activeElement : dialog;
    if (!(target instanceof HTMLElement)) throw new Error('Missing dialog');
    await act(async () => {
        target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, repeat: true }));
    });
    expect(openChanges).toEqual([]);
    await act(async () => {
        target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(openChanges).toEqual([false]);
    expect(pageKeys).toEqual([]);

    window.removeEventListener('keydown', onPageKey);
    await act(async () => { root.unmount(); });
    host.remove();
});

test('a zoom key zooms the picture and goes no further, so a host such as VS Code does not zoom its own window too', async () => {
    dom.window.happyDOM.setViewport({ width: 1407, height: 900 });
    const measure = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function boundingRect(this: HTMLElement) {
        return this.hasAttribute('data-image-area') ? new DOMRect(0, 0, 1407, 900) : measure.call(this);
    };
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const pageKeys: string[] = [];
    const onPageKey = (event: KeyboardEvent) => { pageKeys.push(event.key); };
    window.addEventListener('keydown', onPageKey);
    try {
        const popup = { open: true, title: 'build-passing.png', content: '', image: { url: badge, filename: 'build-passing.png', mimeType: 'image/png' } };
        await act(async () => {
            root.render(
                <I18nProvider>
                    <ToolOutputDialog popup={popup} onOpenChange={() => {}} isMobile={false} />
                </I18nProvider>,
            );
        });
        const img = document.querySelector('[data-image-frame] img');
        if (!img) throw new Error('Missing preview image');
        Object.defineProperty(img, 'naturalWidth', { value: 88 });
        Object.defineProperty(img, 'naturalHeight', { value: 24 });
        await act(async () => { img.dispatchEvent(new Event('load')); });

        const picture = document.querySelector('[data-image-frame] img')?.parentElement;
        const dialog = document.querySelector('[role="dialog"]');
        const target = document.activeElement instanceof HTMLElement && dialog?.contains(document.activeElement) ? document.activeElement : dialog;
        if (!(picture instanceof HTMLElement) || !(target instanceof HTMLElement)) throw new Error('Missing viewer');
        expect(picture.style.transform).toContain('scale(1)');

        await act(async () => {
            target.dispatchEvent(new KeyboardEvent('keydown', { key: '=', code: 'Equal', ctrlKey: true, bubbles: true, cancelable: true }));
        });
        expect(picture.style.transform).not.toContain('scale(1)');
        expect(pageKeys).toEqual([]);
    } finally {
        window.removeEventListener('keydown', onPageKey);
        HTMLElement.prototype.getBoundingClientRect = measure;
        await act(async () => { root.unmount(); });
        host.remove();
    }
});

test('on a phone a small picture keeps its natural size and a tap beside it shows or hides the bar instead of closing', async () => {
    dom.window.happyDOM.setViewport({ width: 390, height: 844 });
    const measure = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function boundingRect(this: HTMLElement) {
        return this.hasAttribute('data-image-frame') ? new DOMRect(0, 0, 390, 844) : measure.call(this);
    };
    try {
        const host = document.createElement('div');
        document.body.append(host);
        const root = createRoot(host);
        const openChanges: boolean[] = [];
        const popup = { open: true, title: 'build-passing.png', content: '', image: { url: badge, filename: 'build-passing.png', mimeType: 'image/png' } };

        await act(async () => {
            root.render(
                <I18nProvider>
                    <ToolOutputDialog popup={popup} onOpenChange={(open) => { openChanges.push(open); }} isMobile />
                </I18nProvider>,
            );
        });

        expect(document.querySelector('[data-image-viewer]')?.getAttribute('data-image-viewer')).toBe('phone');
        const img = document.querySelector('[data-image-frame] img');
        if (!img) throw new Error('Missing preview image');
        Object.defineProperty(img, 'naturalWidth', { value: 88 });
        Object.defineProperty(img, 'naturalHeight', { value: 24 });
        await act(async () => { img.dispatchEvent(new Event('load')); });

        const picture = document.querySelector('[data-image-frame] img')?.parentElement;
        expect(picture?.style.width).toBe('88px');
        expect(picture?.style.transform).toContain('scale(1)');

        const viewer = document.querySelector('[data-image-viewer="phone"]');
        const bar = document.querySelector('[data-image-title-row]');
        if (!(viewer instanceof HTMLElement) || !(bar instanceof HTMLElement)) throw new Error('Missing phone viewer');
        const press = (type: 'pointerdown' | 'pointerup') => viewer.dispatchEvent(
            new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, pointerType: 'mouse', clientX: 20, clientY: 400 }),
        );
        await act(async () => { press('pointerdown'); press('pointerup'); });
        expect(openChanges).toEqual([]);
        expect(bar.inert).toBe(true);
        await act(async () => { press('pointerdown'); press('pointerup'); });
        expect(bar.inert).toBe(false);

        await act(async () => { root.unmount(); });
        host.remove();
    } finally {
        HTMLElement.prototype.getBoundingClientRect = measure;
    }
});
