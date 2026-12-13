import React from 'react';

import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { ContentLoadingState, ContentState } from '@/components/ui/content-state';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { MOBILE_HEADER_BUTTON_CLASS, MOBILE_HEADER_CLASS, MOBILE_HEADER_TITLE_CLASS } from '@/components/ui/mobileHeader';
import { useMeasuredArea, type AreaChange } from '@/hooks/useMeasuredArea';
import { usePreviewDismissLayer } from '@/hooks/usePreviewDismissLayer';
import { useShownAfterFrame } from '@/hooks/useShownAfterFrame';
import type { ToolPreviewLifecycle } from '@/hooks/useToolPreviewOverlayState';
import { registerCloseTabTarget } from '@/lib/closeTabTarget';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { stripHeight } from './imagePreviewLayout';
import { ImagePreviewStrip } from './ImagePreviewStrip';
import {
    actualSizeView,
    clampOffset,
    fitScale,
    isAtFit,
    resizeView,
    stepIndex,
    stepScale,
    zoomAround,
    zoomRange,
    type ImageView,
    type Insets,
    type Size,
} from './imageViewerMath';
import { ImageStage, viewTransform } from './imageViewerStage';
import type { GalleryItem } from './imagePreviewSource';
import type { ToolPopupContent } from './types';
import type { ImagePreviewGallery } from './useImagePreviewGallery';
import { ViewerImage } from './ViewerImage';

type ImagePreviewProps = ToolPreviewLifecycle & {
    popup: ToolPopupContent;
    onOpenChange: (open: boolean) => void;
    gallery: ImagePreviewGallery;
};

const BAR_HEIGHT = 56;
const PAGE_GAP = 24;
const SR_ONLY = 'sr-only';

const NeighbourPage: React.FC<{ item: GalleryItem; bytes: Blob | undefined; alt: string; offset: number; frame: Size }> = ({ item, bytes, alt, offset, frame }) => (
    <div
        aria-hidden="true"
        inert
        className="absolute inset-0 flex items-center justify-center"
        style={{ transform: `translateX(${offset * (frame.width + PAGE_GAP)}px)` }}
    >
        <ViewerImage item={item} bytes={bytes} alt={alt} attempt={0} className="max-h-full max-w-full object-contain" onLoad={() => undefined} onError={() => undefined} />
    </div>
);

export const ImagePreviewPhone: React.FC<ImagePreviewProps> = ({ popup, onOpenChange, onOpenChangeComplete, returnFocus, gallery }) => {
    const { t, direction } = useI18n();
    const { items, index, current, select, view, setView, sizeOf, recordSize, bytesOf, bytesFailed, requestBytes, retryBytes, download, share } = gallery;
    const natural = sizeOf(current.url);
    const [chromeHidden, setChromeHidden] = React.useState(false);
    const [attempt, setAttempt] = React.useState(0);
    const [failedKey, setFailedKey] = React.useState<string | null>(null);
    const stageRef = React.useRef<ImageStage | null>(null);
    stageRef.current ??= new ImageStage({ scale: 1, x: 0, y: 0 });
    const stage = stageRef.current;
    const hasMultipleImages = items.length > 1;
    const labelOf = (itemIndex: number) => items[itemIndex]?.filename || t('chat.imageViewer.untitled', { number: itemIndex + 1 });
    const title = labelOf(index);
    const currentBytes = bytesOf(index);
    const loadKey = `${current.url}:${attempt}`;
    const failed = failedKey === loadKey || bytesFailed(index);
    const afterOpen = useShownAfterFrame(popup.open);
    const rtl = direction === 'rtl';

    const insetsFor = (hidden: boolean): Insets => ({
        top: hidden ? 0 : BAR_HEIGHT,
        right: 0,
        bottom: hidden || !hasMultipleImages ? 0 : stripHeight('phone'),
        left: 0,
    });

    const onAreaChange = (change: AreaChange) => {
        const live = liveRef.current;
        if (!live.natural || !live.view) return;
        if (change.rotated) {
            setView(null);
            return;
        }
        const resized = resizeView(live.view, live.natural, change.from, change.to, live.insets);
        setView(isAtFit(resized.scale, fitScale(live.natural, change.to)) ? null : resized);
    };
    const [frameRef, frame] = useMeasuredArea<HTMLDivElement>(onAreaChange);

    const fit = natural && frame ? fitScale(natural, frame) : 1;
    const range = zoomRange(fit);
    const insets = insetsFor(chromeHidden);
    const shown: ImageView = view ?? { scale: fit, x: 0, y: 0 };
    const atActualSize = natural !== null && Math.abs(shown.scale - 1) < 0.001 && !isAtFit(shown.scale, fit);
    const showsActualSize = natural !== null && fit < 0.999;
    const live = { natural, frame, fit, range, insets, view, index, count: items.length };
    const liveRef = React.useRef(live);
    liveRef.current = live;

    const commit = (next: ImageView | null) => {
        const state = liveRef.current;
        if (!state.natural || !state.frame) return;
        if (!next || isAtFit(next.scale, state.fit)) {
            stage.show({ scale: state.fit, x: 0, y: 0 });
            setView(null);
            return;
        }
        const clamped = clampOffset(next, state.natural, state.frame, state.insets);
        stage.show(clamped);
        setView(clamped);
    };

    const zoomStep = (step: 1 | -1) => {
        const state = liveRef.current;
        if (!state.natural) return;
        const base = state.view ?? { scale: state.fit, x: 0, y: 0 };
        stage.sync(base);
        commit(zoomAround(base, stepScale(base.scale, step, state.range), { x: 0, y: 0 }));
    };

    const toggleActualSize = () => {
        const state = liveRef.current;
        if (!state.natural || !state.frame) return;
        stage.sync(state.view ?? { scale: state.fit, x: 0, y: 0 });
        if (atActualSize) commit(null);
        else commit(actualSizeView(state.natural, state.frame, state.insets));
    };

    const stepTo = (delta: number) => {
        const state = liveRef.current;
        const next = stepIndex(state.index, delta, state.count);
        if (next === null) return;
        select(next);
    };

    const close = React.useCallback(() => onOpenChange(false), [onOpenChange]);
    const stepBack = (): boolean => {
        if (liveRef.current.view === null) return false;
        commit(null);
        setChromeHidden(false);
        return true;
    };
    usePreviewDismissLayer(popup.open, onOpenChange, stepBack);

    const rootRef = React.useCallback((node: HTMLDivElement | null) => {
        if (!node) return undefined;
        return registerCloseTabTarget(() => onOpenChange(false), { current: node }, 2);
    }, [onOpenChange]);

    const onLoad = (image: HTMLImageElement) => {
        if (image.naturalWidth > 0 && image.naturalHeight > 0) recordSize(current.url, { width: image.naturalWidth, height: image.naturalHeight });
    };

    const retry = () => {
        setFailedKey(null);
        setAttempt((value) => value + 1);
        if (current.protected) retryBytes(index);
    };

    const neighbours = afterOpen && natural && frame ? [-1, 1].flatMap((delta) => {
        const neighbourIndex = stepIndex(index, delta, items.length);
        const item = neighbourIndex === null ? undefined : items[neighbourIndex];
        if (neighbourIndex === null || !item) return [];
        return [{ delta, item, neighbourIndex }];
    }) : [];

    const chromeClass = cn('transition-opacity duration-150 ease-out motion-reduce:transition-none', chromeHidden && 'pointer-events-none opacity-0');

    return (
        <Dialog open={popup.open} onOpenChange={(next) => { if (!next) close(); }} onOpenChangeComplete={onOpenChangeComplete}>
            <DialogContent
                aria-label={title}
                showCloseButton={false}
                fullWindow
                layerClassName="items-start p-0 z-[70]"
                backdropProps={{ className: 'z-[70] bg-transparent backdrop-blur-none' }}
                finalFocus={returnFocus ? { current: returnFocus } : undefined}
                className="oc-side-safe-area h-full w-full max-h-none max-w-none gap-0 overflow-clip rounded-none bg-transparent p-0 shadow-none data-[starting-style]:scale-100 data-[ending-style]:scale-100"
            >
                <div ref={rootRef} className="relative h-full w-full touch-none select-none overscroll-contain" data-image-viewer="phone">
                    <div aria-hidden="true" className="absolute inset-0 bg-background" />
                    <div ref={frameRef} data-image-frame="" className="absolute inset-0 overflow-clip">
                        {frame ? (
                            <div className="absolute inset-0">
                                {failed ? null : (
                                    <div
                                        ref={stage.attachPicture}
                                        className="absolute left-1/2 top-1/2 origin-center"
                                        style={natural
                                            ? { width: natural.width, height: natural.height, transform: viewTransform(shown) }
                                            : { width: frame.width, height: frame.height, transform: 'translate(-50%, -50%)' }}
                                    >
                                        <ViewerImage
                                            item={current}
                                            bytes={currentBytes}
                                            alt={title}
                                            attempt={attempt}
                                            className={natural ? undefined : 'invisible object-contain'}
                                            onLoad={onLoad}
                                            onError={() => setFailedKey(loadKey)}
                                        />
                                    </div>
                                )}
                                {neighbours.map(({ delta, item, neighbourIndex }) => (
                                    <NeighbourPage
                                        key={`${neighbourIndex}:${item.url}`}
                                        item={item}
                                        bytes={bytesOf(neighbourIndex)}
                                        alt={labelOf(neighbourIndex)}
                                        offset={rtl ? -delta : delta}
                                        frame={frame}
                                    />
                                ))}
                            </div>
                        ) : null}
                        {!natural && !failed ? (
                            <ContentLoadingState label={t('common.image.loading')} className="pointer-events-none absolute inset-0" />
                        ) : null}
                        {failed ? (
                            <ContentState
                                className="absolute inset-0"
                                icon={<Icon name="image" className="size-10 text-muted-foreground" />}
                                title={t('common.image.loadFailed')}
                                actions={(
                                    <Button type="button" variant="outline" size="sm" onClick={retry}>
                                        <Icon name="refresh" className="me-2 size-4" />
                                        {t('common.image.retry')}
                                    </Button>
                                )}
                            />
                        ) : null}
                    </div>

                    <div
                        data-image-title-row=""
                        inert={chromeHidden}
                        className={cn('absolute inset-x-0 top-0 bg-background pt-[var(--oc-safe-area-top)]', chromeClass)}
                    >
                        <div className={MOBILE_HEADER_CLASS}>
                            <button type="button" className={MOBILE_HEADER_BUTTON_CLASS} aria-label={t('chat.toolOutputDialog.image.closeAria')} onClick={close}>
                                <Icon name="close" className="size-5" />
                            </button>
                            <div dir="auto" className={cn(MOBILE_HEADER_TITLE_CLASS, 'min-w-0 flex-1 truncate')}>{title}</div>
                            {showsActualSize ? (
                                <button
                                    type="button"
                                    className={cn(MOBILE_HEADER_BUTTON_CLASS, 'typography-ui-label font-medium tabular-nums', atActualSize && 'bg-interactive-selection text-interactive-selection-foreground')}
                                    aria-label={atActualSize ? t('filesView.artifact.image.fitTitle') : t('filesView.artifact.image.actualTitle')}
                                    aria-pressed={atActualSize}
                                    onClick={toggleActualSize}
                                >
                                    1:1
                                </button>
                            ) : null}
                            {download ? (
                                <button type="button" className={MOBILE_HEADER_BUTTON_CLASS} aria-label={t('chat.image.download')} onClick={download}>
                                    <Icon name="download" className="size-5" />
                                </button>
                            ) : null}
                            {share ? (
                                <button type="button" className={MOBILE_HEADER_BUTTON_CLASS} aria-label={t('chat.imageViewer.share')} onClick={share}>
                                    <Icon name="share" className="size-5" />
                                </button>
                            ) : null}
                        </div>
                    </div>

                    {hasMultipleImages && afterOpen ? (
                        <div inert={chromeHidden} className={cn('absolute inset-x-0 bottom-0 bg-background pb-[var(--oc-safe-area-bottom)]', chromeClass)}>
                            <ImagePreviewStrip
                                items={items}
                                index={index}
                                bytesOf={bytesOf}
                                requestBytes={requestBytes}
                                labelOf={labelOf}
                                onSelect={(next) => stepTo(next - index)}
                                variant="phone"
                            />
                        </div>
                    ) : null}

                    <div className={SR_ONLY}>
                        {hasMultipleImages ? (
                            <>
                                <button type="button" disabled={index === 0} onClick={() => stepTo(-1)}>{t('chat.toolOutputDialog.image.previousAria')}</button>
                                <button type="button" disabled={index === items.length - 1} onClick={() => stepTo(1)}>{t('chat.toolOutputDialog.image.nextAria')}</button>
                            </>
                        ) : null}
                        <button type="button" disabled={!natural || shown.scale >= range.max} onClick={() => zoomStep(1)}>{t('filesView.artifact.image.zoomIn')}</button>
                        <button type="button" disabled={!natural || isAtFit(shown.scale, fit)} onClick={() => zoomStep(-1)}>{t('filesView.artifact.image.zoomOut')}</button>
                        <button type="button" disabled={!natural || view === null} onClick={() => commit(null)}>{t('filesView.artifact.image.fitTitle')}</button>
                    </div>
                </div>
            </DialogContent>
        </Dialog>
    );
};
