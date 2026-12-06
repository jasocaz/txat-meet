'use client';

import React from 'react';
import styles from '@/styles/LivingGlass.module.css';
import type { GlassSpotlightPacket } from '@/lib/useComprehensionSync';

export type SelectedWordContext = {
  word: string;
  translatedSentence: string;
  sourceSentence: string;
  turnId: string;
  anchorRect: { top: number; left: number; width: number; height: number };
};

type NuanceData = {
  originalPhrase: string;
  literal: string;
  nuance: string;
  rephrases: string[];
};

export function WordBridgePopover({
  selection,
  targetLanguage,
  onClose,
  onShareSpotlight,
  onUseRephrase,
}: {
  selection: SelectedWordContext;
  targetLanguage: string;
  onClose: () => void;
  onShareSpotlight: (payload: {
    word: string;
    translatedSentence: string;
    sourceSentence: string;
    nuanceData?: NuanceData;
  }) => void;
  onUseRephrase?: (phrase: string) => void;
}) {
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [data, setData] = React.useState<NuanceData | null>(null);
  const [shared, setShared] = React.useState(false);

  React.useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setData(null);
    setShared(false);

    fetch('/api/nuance', {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        word: selection.word,
        translatedSentence: selection.translatedSentence,
        sourceSentence: selection.sourceSentence,
        targetLanguage,
      }),
    })
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error || 'Could not inspect this phrase.');
        setData(json as NuanceData);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err?.message || 'Could not inspect this phrase.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [
    selection.word,
    selection.translatedSentence,
    selection.sourceSentence,
    targetLanguage,
  ]);

  // Compute clamped viewport position near tapped word on desktop; CSS bottom sheet handles mobile
  const positionStyle = React.useMemo((): React.CSSProperties | undefined => {
    if (typeof window === 'undefined') {
      return { left: '50%', top: '30%', transform: 'translateX(-50%)' };
    }
    if (window.innerWidth < 768) {
      return undefined;
    }
    const cardWidth = Math.min(360, window.innerWidth - 28);
    const centerX = selection.anchorRect.left + selection.anchorRect.width / 2;
    const left = Math.max(
      14,
      Math.min(window.innerWidth - cardWidth - 14, centerX - cardWidth / 2),
    );
    const showAbove = selection.anchorRect.top > 310;
    if (showAbove) {
      return {
        left,
        bottom: Math.max(20, window.innerHeight - selection.anchorRect.top + 12),
      };
    }
    return {
      left,
      top: Math.min(window.innerHeight - 280, selection.anchorRect.top + selection.anchorRect.height + 12),
    };
  }, [selection.anchorRect]);

  const handleShare = () => {
    onShareSpotlight({
      word: selection.word,
      translatedSentence: selection.translatedSentence,
      sourceSentence: selection.sourceSentence,
      nuanceData: data ?? undefined,
    });
    setShared(true);
  };

  return (
    <>
      <div className={styles.wordPopoverBackdrop} onClick={onClose} />
      <div
        className={styles.wordPopover}
        style={positionStyle}
        role="dialog"
        aria-label={`Word bridge for ${selection.word}`}
      >
        <div className={styles.popoverHandle} aria-hidden="true" />
        <div className={styles.popoverHeader}>
          <div>
            <div className={styles.popoverWord}>{selection.word}</div>
            {data?.originalPhrase && (
              <div className={styles.popoverOriginal}>Original: {data.originalPhrase}</div>
            )}
          </div>
          <button
            type="button"
            className={styles.popoverClose}
            onClick={onClose}
            aria-label="Close word bridge"
          >
            ✕
          </button>
        </div>

        {loading && (
          <div className={styles.popoverText} style={{ opacity: 0.6 }}>
            Bridging meaning…
          </div>
        )}

        {error && (
          <div className={styles.popoverText} style={{ color: '#ff9c93' }}>
            {error}
          </div>
        )}

        {!loading && !error && data && (
          <>
            {data.literal && (
              <>
                <div className={styles.popoverSectionLabel}>Literal</div>
                <div className={styles.popoverText}>{data.literal}</div>
              </>
            )}

            {data.nuance && (
              <>
                <div className={styles.popoverSectionLabel}>Nuance</div>
                <div className={styles.popoverText}>{data.nuance}</div>
              </>
            )}

            {data.rephrases.length > 0 && (
              <>
                <div className={styles.popoverSectionLabel}>Another way to say it</div>
                <div className={styles.rephraseList}>
                  {data.rephrases.map((phrase, idx) => (
                    <button
                      key={idx}
                      type="button"
                      className={styles.rephraseChip}
                      onClick={() => {
                        onUseRephrase?.(phrase);
                        onClose();
                      }}
                      title="Use this phrase in the message bar"
                    >
                      “{phrase}”
                    </button>
                  ))}
                </div>
              </>
            )}
          </>
        )}

        <div className={styles.popoverActions}>
          <button
            type="button"
            className={`${styles.spotlightBtn} ${shared ? styles.spotlightBtnShared : ''}`}
            onClick={handleShare}
          >
            {shared ? 'Spotlighted for everyone ✓' : 'Spotlight for everyone'}
          </button>
        </div>
      </div>
    </>
  );
}

export function SharedSpotlightToast({
  spotlight,
  onDismiss,
}: {
  spotlight: Extract<GlassSpotlightPacket, { type: 'open' }>;
  onDismiss: () => void;
}) {
  return (
    <div className={styles.sharedSpotlight} role="status" aria-live="polite">
      <div className={styles.sharedSpotlightTop}>
        <span className={styles.sharedSpotlightMeta}>
          Word bridge · {spotlight.fromName}
        </span>
        <button
          type="button"
          className={styles.sharedSpotlightDismiss}
          onClick={onDismiss}
        >
          Got it
        </button>
      </div>
      <div className={styles.popoverWord} style={{ fontSize: 16 }}>
        “{spotlight.word}”
        {spotlight.originalPhrase && spotlight.originalPhrase !== spotlight.word && (
          <span style={{ fontWeight: 400, opacity: 0.65, marginLeft: 8, fontSize: 13 }}>
            ({spotlight.originalPhrase})
          </span>
        )}
      </div>
      {spotlight.nuance && (
        <div className={styles.popoverText} style={{ marginTop: 6 }}>
          {spotlight.nuance}
        </div>
      )}
      {!spotlight.nuance && spotlight.translatedSentence && (
        <div className={styles.popoverText} style={{ marginTop: 6, opacity: 0.8 }}>
          {spotlight.translatedSentence}
        </div>
      )}
    </div>
  );
}
