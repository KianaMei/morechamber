import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

import { registerRuntimeAPIs } from '@/contexts/runtimeAPIRegistry';
import type { RuntimeAPIs } from '@/lib/api/types';

const page = new Window({ url: 'https://openchamber.test/' });
const saved = { window: globalThis.window, navigator: globalThis.navigator, File: globalThis.File };
Object.assign(globalThis, { window: page, navigator: page.navigator, File: page.File });

const { pictureActionPlan } = await import('./pictureActions');

type NativeWindow = typeof page & { Capacitor?: unknown; ocPictureSave?: unknown };
// SAFETY: the shells add these two globals to the window; the test adds and removes them itself.
const nativeWindow = page as NativeWindow;
// SAFETY: the test controls the navigator it hands to the module and only adds the one method under test.
const testNavigator = page.navigator as typeof page.navigator & { canShare?: (data: { files: File[] }) => boolean };

afterEach(() => {
    delete nativeWindow.Capacitor;
    delete nativeWindow.ocPictureSave;
    delete testNavigator.canShare;
    registerRuntimeAPIs(null);
});

describe('which picture actions the viewer offers', () => {
    test('a computer downloads through the browser and offers no Share', () => {
        testNavigator.canShare = () => true;
        expect(pictureActionPlan({ handheld: false, svg: false })).toEqual({ download: 'link', share: null });
    });

    test('a phone or tablet browser downloads and shares files when the browser can', () => {
        testNavigator.canShare = () => true;
        expect(pictureActionPlan({ handheld: true, svg: false })).toEqual({ download: 'link', share: 'web' });
        testNavigator.canShare = () => false;
        expect(pictureActionPlan({ handheld: true, svg: false })).toEqual({ download: 'link', share: null });
    });

    test('the iOS app saves to Photos and shares; without the plugin it only shares; an SVG is never saved', () => {
        nativeWindow.Capacitor = { getPlatform: () => 'ios', isNativePlatform: () => true, isPluginAvailable: (name: string) => name === 'PictureSave' };
        expect(pictureActionPlan({ handheld: true, svg: false })).toEqual({ download: 'device', share: 'native' });
        expect(pictureActionPlan({ handheld: true, svg: true })).toEqual({ download: null, share: 'native' });
        nativeWindow.Capacitor = { getPlatform: () => 'ios', isNativePlatform: () => true, isPluginAvailable: () => false };
        expect(pictureActionPlan({ handheld: true, svg: false })).toEqual({ download: null, share: 'native' });
    });

    test('the Android app saves to the Gallery only when its main-frame channel exists', () => {
        nativeWindow.Capacitor = { getPlatform: () => 'android', isNativePlatform: () => true };
        expect(pictureActionPlan({ handheld: true, svg: false })).toEqual({ download: null, share: 'native' });
        nativeWindow.ocPictureSave = { postMessage: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined };
        expect(pictureActionPlan({ handheld: true, svg: false })).toEqual({ download: 'device', share: 'native' });
    });

    test('VS Code offers neither', () => {
        // SAFETY: only `runtime.isVSCode` is read by the code under test.
        registerRuntimeAPIs({ runtime: { platform: 'vscode', isDesktop: false, isVSCode: true } } as RuntimeAPIs);
        testNavigator.canShare = () => true;
        expect(pictureActionPlan({ handheld: true, svg: false })).toEqual({ download: null, share: null });
    });
});

afterAll(() => {
    Object.assign(globalThis, saved);
});
