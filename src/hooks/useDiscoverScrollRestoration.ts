import type { RestorableDiscoverMediaType } from '@app/utils/discoverScrollRestoration';
import {
  getScrollRestorationAction,
  isMediaDetailPath,
  readDiscoverScrollEntry,
  saveDiscoverScrollEntry,
} from '@app/utils/discoverScrollRestoration';
import { useRouter } from 'next/router';
import { useEffect, useRef, useState } from 'react';

type UseDiscoverScrollRestorationOptions = {
  mediaType: RestorableDiscoverMediaType;
  shuffleSeed?: string;
  itemCount: number;
  isLoading: boolean;
  isReachingEnd: boolean;
  fetchMore: () => void;
  autoLoadPages?: boolean;
};

const currentPath = (): string =>
  `${window.location.pathname}${window.location.search}${window.location.hash}`;

const useDiscoverScrollRestoration = ({
  mediaType,
  shuffleSeed,
  itemCount,
  isLoading,
  isReachingEnd,
  fetchMore,
}: UseDiscoverScrollRestorationOptions): void => {
  const router = useRouter();
  const itemCountRef = useRef(itemCount);
  const loadRequestedRef = useRef<number | undefined>(undefined);
  const [entry, setEntry] = useState(() =>
    typeof window === 'undefined'
      ? undefined
      : readDiscoverScrollEntry(currentPath())
  );

  itemCountRef.current = itemCount;

  useEffect(() => {
    if (!router.isReady) {
      return;
    }

    const readCurrentEntry = () =>
      setEntry(readDiscoverScrollEntry(currentPath()));
    readCurrentEntry();
    window.addEventListener('popstate', readCurrentEntry);
    router.events.on('routeChangeComplete', readCurrentEntry);

    return () => {
      window.removeEventListener('popstate', readCurrentEntry);
      router.events.off('routeChangeComplete', readCurrentEntry);
    };
  }, [router.asPath, router.events, router.isReady]);

  useEffect(() => {
    const saveScrollPosition = (url: string) => {
      if (!isMediaDetailPath(url, mediaType)) {
        return;
      }

      saveDiscoverScrollEntry({
        path: currentPath(),
        scrollY: window.scrollY,
        itemCount: itemCountRef.current,
        shuffleSeed,
      });
    };

    router.events.on('routeChangeStart', saveScrollPosition);

    return () => router.events.off('routeChangeStart', saveScrollPosition);
  }, [mediaType, router.asPath, router.events, shuffleSeed]);

  const action = getScrollRestorationAction({
    entry,
    itemCount,
    isLoading,
    isReachingEnd,
  });

  useEffect(() => {
    if (isLoading) {
      loadRequestedRef.current = undefined;
      return;
    }

    if (action === 'load-more') {
      if (loadRequestedRef.current !== itemCount) {
        loadRequestedRef.current = itemCount;
        fetchMore();
      }
    }
  }, [action, fetchMore, isLoading, itemCount]);

  useEffect(() => {
    if (action !== 'restore' || !entry) {
      return;
    }

    let secondFrame: number | undefined;
    let restored = false;
    const restore = () => {
      if (restored) return;
      restored = true;
      window.clearTimeout(fallbackTimer);
      window.scrollTo({ top: entry.scrollY, left: 0, behavior: 'auto' });
      setEntry(undefined);
    };
    const fallbackTimer = window.setTimeout(restore, 250);
    const firstFrame = window.requestAnimationFrame(() => {
      secondFrame = window.requestAnimationFrame(() => {
        restore();
      });
    });

    return () => {
      window.cancelAnimationFrame(firstFrame);
      if (secondFrame !== undefined) {
        window.cancelAnimationFrame(secondFrame);
      }
      window.clearTimeout(fallbackTimer);
    };
  }, [action, entry]);
};

export default useDiscoverScrollRestoration;
