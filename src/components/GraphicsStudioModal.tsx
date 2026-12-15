import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Layers,
  Palette,
  Save,
  Sparkles,
  X,
} from 'lucide-react';
import { ApiAsset, apiRequest } from '../api/client';

export type StudioLayoutId =
  | 'editorial_split'
  | 'hero_flyer'
  | 'scripture_quote'
  | 'carousel_cover'
  | 'vertical_cover';

export interface GraphicPreflightCheck {
  code: string;
  label: string;
  passed: boolean;
  severity: 'blocker' | 'warning';
  detail: string;
}

export interface GraphicDesignSpec {
  layoutId: StudioLayoutId;
  width: number;
  height: number;
  exportPresetLabel: string;
  backgroundColor: string;
  accentColor: string;
  secondaryColor: string;
  textColor: string;
  photoLayer: {
    visible: boolean;
    assetId: string | null;
    preserveOriginalIdentity: true;
    cropX: number;
    cropY: number;
    zoom: number;
    scrimOpacity: number;
  };
  logoLayer: {
    visible: boolean;
    assetId: string | null;
    position: 'top_left' | 'top_right' | 'bottom_left' | 'bottom_right';
    scale: number;
  };
  shapeLayer: {
    visible: boolean;
    showFrameBorder: boolean;
    showAccentBar: boolean;
  };
  textLayers: {
    visible: boolean;
    eyebrow: string;
    headline: string;
    subheadline: string;
    metaLine: string;
    ctaLabel: string;
    safePaddingPx: number;
  };
  checks: GraphicPreflightCheck[];
}

interface GraphicsStudioModalProps {
  workspaceId: string;
  workspaceName: string;
  entryId: string;
  destinationLabel: string;
  initialSpec: GraphicDesignSpec;
  assets: ApiAsset[];
  onClose: () => void;
  onSaved: (updatedSpec: GraphicDesignSpec, renderedAssetId?: string) => Promise<void>;
  onNotify: (msg: string) => void;
}

const EXPORT_PRESETS = [
  { label: '4:5 Portrait Flyer / Post (1080×1350)', width: 1080, height: 1350 },
  { label: '1:1 Square Quote / Feed (1080×1080)', width: 1080, height: 1080 },
  { label: '16:9 Landscape LinkedIn / FB (1200×628)', width: 1200, height: 628 },
  { label: '9:16 Vertical Cover / Story (1080×1920)', width: 1080, height: 1920 },
  { label: '2:3 Pinterest Pin (1000×1500)', width: 1000, height: 1500 },
];

const LAYOUT_OPTIONS: Array<{ id: StudioLayoutId; label: string }> = [
  { id: 'hero_flyer', label: 'Hero Event Flyer' },
  { id: 'editorial_split', label: 'Editorial Split Frame' },
  { id: 'scripture_quote', label: 'Quote / Encouragement Card' },
  { id: 'carousel_cover', label: 'Magazine Carousel Cover' },
  { id: 'vertical_cover', label: 'Vertical 9:16 Cover' },
];

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const test = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && cur) {
      lines.push(cur);
      cur = w;
      if (lines.length >= maxLines) break;
    } else {
      cur = test;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  return lines;
}

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  cropX: number,
  cropY: number,
  zoom: number
) {
  const imgRatio = img.width / img.height;
  const boxRatio = dw / dh;
  let sw = img.width;
  let sh = img.height;
  if (imgRatio > boxRatio) {
    sw = img.height * boxRatio;
  } else {
    sh = img.width / boxRatio;
  }
  const safeZoom = Math.max(1, Math.min(2, zoom));
  sw /= safeZoom;
  sh /= safeZoom;
  const sx = Math.max(0, Math.min(img.width - sw, ((img.width - sw) * cropX) / 100));
  const sy = Math.max(0, Math.min(img.height - sh, ((img.height - sh) * cropY) / 100));
  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
}

export const GraphicsStudioModal: React.FC<GraphicsStudioModalProps> = ({
  workspaceId,
  workspaceName,
  entryId,
  destinationLabel,
  initialSpec,
  assets,
  onClose,
  onSaved,
  onNotify,
}) => {
  const [spec, setSpec] = useState<GraphicDesignSpec>(initialSpec);
  const [saving, setSaving] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const imageAssets = useMemo(() => assets.filter((a) => a.mediaType === 'IMAGE'), [assets]);
  const photoAsset = useMemo(
    () => imageAssets.find((a) => a.id === spec.photoLayer.assetId) ?? null,
    [imageAssets, spec.photoLayer.assetId]
  );
  const logoAsset = useMemo(
    () => imageAssets.find((a) => a.id === spec.logoLayer.assetId) ?? null,
    [imageAssets, spec.logoLayer.assetId]
  );

  // Live preflight check calculation
  const liveChecks = useMemo<GraphicPreflightCheck[]>(() => {
    const checks: GraphicPreflightCheck[] = [];
    const maxHead = spec.width < 1100 ? 58 : 70;
    const headOk = spec.textLayers.headline.trim().length <= maxHead;
    checks.push({
      code: 'text_overflow',
      label: 'Text Overflow',
      passed: headOk,
      severity: 'warning',
      detail: headOk
        ? 'Headline fits comfortably within the typographic grid.'
        : `Headline exceeds ${maxHead} chars — shorten slightly for clean line breaks.`,
    });
    checks.push({
      code: 'missing_logo',
      label: 'Workspace Logo',
      passed: Boolean(spec.logoLayer.visible && spec.logoLayer.assetId),
      severity: 'warning',
      detail:
        spec.logoLayer.visible && spec.logoLayer.assetId
          ? 'Confirmed workspace logo layer active.'
          : 'Assign a workspace logo layer for brand consistency.',
    });
    const minPad = spec.height >= 1900 ? 80 : 56;
    checks.push({
      code: 'safe_area',
      label: 'Safe Area Margin',
      passed: spec.textLayers.safePaddingPx >= minPad,
      severity: 'warning',
      detail:
        spec.textLayers.safePaddingPx >= minPad
          ? `Content stays inside ${spec.textLayers.safePaddingPx}px safe margin.`
          : `Increase safe padding to at least ${minPad}px.`,
    });
    const needsPhoto = spec.layoutId === 'hero_flyer' || spec.layoutId === 'editorial_split';
    checks.push({
      code: 'missing_asset',
      label: 'Supplied Client Photo',
      passed: !needsPhoto || Boolean(spec.photoLayer.visible && spec.photoLayer.assetId),
      severity: needsPhoto ? 'blocker' : 'warning',
      detail:
        spec.photoLayer.visible && spec.photoLayer.assetId
          ? 'Original supplied photo preserved intact on dedicated photo layer.'
          : needsPhoto
          ? 'Select a supplied photo from this workspace’s Content Bank.'
          : 'Typography-led layout (photo optional).',
    });
    return checks;
  }, [spec]);

  // Real layered Canvas renderer (full export resolution!)
  useEffect(() => {
    let cancelled = false;
    const render = async () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      canvas.width = spec.width;
      canvas.height = spec.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const [photoImg, logoImg] = await Promise.all([
        spec.photoLayer.visible && photoAsset ? loadImage(photoAsset.downloadUrl) : Promise.resolve(null),
        spec.logoLayer.visible && logoAsset ? loadImage(logoAsset.downloadUrl) : Promise.resolve(null),
      ]);
      if (cancelled) return;

      const W = spec.width;
      const H = spec.height;
      const pad = Math.max(40, spec.textLayers.safePaddingPx);

      // Layer 1: Background Canvas
      ctx.fillStyle = spec.backgroundColor;
      ctx.fillRect(0, 0, W, H);

      // Subtle atmospheric studio radial glow
      const glow = ctx.createRadialGradient(W * 0.82, H * 0.16, 20, W * 0.82, H * 0.16, W * 0.72);
      glow.addColorStop(0, `${spec.accentColor}38`);
      glow.addColorStop(1, 'transparent');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, W, H);

      // Layer 2: Supplied Photo Layer (preserving original people/identity intact!)
      if (photoImg && spec.photoLayer.visible) {
        ctx.save();
        if (spec.layoutId === 'editorial_split') {
          const photoH = Math.round(H * 0.54);
          ctx.beginPath();
          ctx.roundRect(pad, pad + 84, W - pad * 2, photoH - 40, 28);
          ctx.clip();
          drawCoverImage(
            ctx,
            photoImg,
            pad,
            pad + 84,
            W - pad * 2,
            photoH - 40,
            spec.photoLayer.cropX,
            spec.photoLayer.cropY,
            spec.photoLayer.zoom
          );
        } else if (spec.layoutId === 'carousel_cover') {
          const photoH = Math.round(H * 0.46);
          ctx.beginPath();
          ctx.roundRect(pad, H - pad - photoH, W - pad * 2, photoH, 26);
          ctx.clip();
          drawCoverImage(
            ctx,
            photoImg,
            pad,
            H - pad - photoH,
            W - pad * 2,
            photoH,
            spec.photoLayer.cropX,
            spec.photoLayer.cropY,
            spec.photoLayer.zoom
          );
        } else {
          // Full-bleed Hero Flyer / Vertical Cover
          drawCoverImage(
            ctx,
            photoImg,
            0,
            0,
            W,
            H,
            spec.photoLayer.cropX,
            spec.photoLayer.cropY,
            spec.photoLayer.zoom
          );
          const scrim = ctx.createLinearGradient(0, H * 0.15, 0, H);
          scrim.addColorStop(0, `rgba(8,8,12,${Math.max(0.12, spec.photoLayer.scrimOpacity * 0.35)})`);
          scrim.addColorStop(0.55, `rgba(8,8,12,${spec.photoLayer.scrimOpacity * 0.75})`);
          scrim.addColorStop(1, `rgba(8,8,12,${Math.min(0.94, spec.photoLayer.scrimOpacity + 0.25)})`);
          ctx.fillStyle = scrim;
          ctx.fillRect(0, 0, W, H);
        }
        ctx.restore();
      }

      // Layer 3: Brand Shapes & Architectural Framing
      if (spec.shapeLayer.visible) {
        if (spec.shapeLayer.showFrameBorder) {
          ctx.strokeStyle = 'rgba(255,255,255,0.14)';
          ctx.lineWidth = 2;
          ctx.strokeRect(pad * 0.55, pad * 0.55, W - pad * 1.1, H - pad * 1.1);
        }
        if (spec.shapeLayer.showAccentBar) {
          ctx.fillStyle = spec.accentColor;
          ctx.fillRect(pad, H - pad * 0.55, 110, 6);
        }
      }

      // Layer 4: Crisp Editable Typography Layers
      if (spec.textLayers.visible) {
        ctx.fillStyle = spec.textColor;
        const contentW = W - pad * 2;
        const isQuote = spec.layoutId === 'scripture_quote';
        const isCarousel = spec.layoutId === 'carousel_cover';
        const textStartY = isQuote
          ? H * 0.32
          : isCarousel
          ? pad + 135
          : spec.layoutId === 'editorial_split'
          ? H * 0.62
          : spec.height >= 1900
          ? H * 0.54
          : H * 0.56;

        // Eyebrow pill
        if (spec.textLayers.eyebrow.trim()) {
          ctx.font = '800 22px "Plus Jakarta Sans", Inter, sans-serif';
          const ew = Math.min(contentW, ctx.measureText(spec.textLayers.eyebrow).width + 38);
          ctx.fillStyle = spec.accentColor;
          ctx.beginPath();
          ctx.roundRect(pad, textStartY - 58, ew, 40, 20);
          ctx.fill();
          ctx.fillStyle = '#FFFFFF';
          ctx.fillText(spec.textLayers.eyebrow.slice(0, 36), pad + 19, textStartY - 31);
        }

        // Headline
        const headSize = W < 1100 ? (isQuote ? 60 : 64) : 56;
        ctx.font = `800 ${headSize}px "Plus Jakarta Sans", Inter, sans-serif`;
        ctx.fillStyle = spec.textColor;
        const headLines = wrapLines(ctx, spec.textLayers.headline, contentW, 3);
        let yCursor = textStartY + 26;
        for (const line of headLines) {
          ctx.fillText(line, pad, yCursor);
          yCursor += headSize * 1.15;
        }

        // Subheadline
        if (spec.textLayers.subheadline.trim()) {
          yCursor += 10;
          ctx.font = '500 28px "Plus Jakarta Sans", Inter, sans-serif';
          ctx.fillStyle = 'rgba(244,244,246,0.88)';
          const subLines = wrapLines(ctx, spec.textLayers.subheadline, contentW, 3);
          for (const line of subLines) {
            ctx.fillText(line, pad, yCursor);
            yCursor += 38;
          }
        }

        // Date / Time / Location Meta Line
        if (spec.textLayers.metaLine.trim()) {
          yCursor += 16;
          ctx.font = '700 25px "Plus Jakarta Sans", Inter, sans-serif';
          ctx.fillStyle = spec.secondaryColor;
          ctx.fillText(spec.textLayers.metaLine.slice(0, 72), pad, yCursor);
          yCursor += 44;
        }

        // CTA Pill
        if (spec.textLayers.ctaLabel.trim() && yCursor + 54 < H - pad * 0.7) {
          ctx.font = '800 24px "Plus Jakarta Sans", Inter, sans-serif';
          const cw = Math.min(contentW, ctx.measureText(spec.textLayers.ctaLabel).width + 44);
          ctx.fillStyle = '#FFFFFF';
          ctx.beginPath();
          ctx.roundRect(pad, yCursor, cw, 50, 14);
          ctx.fill();
          ctx.fillStyle = '#0B0B0E';
          ctx.fillText(spec.textLayers.ctaLabel, pad + 22, yCursor + 33);
        }
      }

      // Layer 5: Crisp Workspace Logo Layer (never distorted, aspect ratio preserved)
      if (spec.logoLayer.visible) {
        const logoH = Math.round(58 * spec.logoLayer.scale);
        const topSafe = spec.height >= 1900 ? Math.max(pad, 130) : pad;
        if (logoImg) {
          const ratio = logoImg.width / Math.max(1, logoImg.height);
          const logoW = Math.round(logoH * ratio);
          const lx =
            spec.logoLayer.position.endsWith('right') ? W - pad - logoW : pad;
          const ly =
            spec.logoLayer.position.startsWith('bottom') ? H - pad - logoH : topSafe;
          ctx.drawImage(logoImg, lx, ly, logoW, logoH);
        } else {
          // Clean typographic lockup fallback when logo asset isn't uploaded yet
          ctx.font = '800 24px "Plus Jakarta Sans", Inter, sans-serif';
          ctx.fillStyle = 'rgba(255,255,255,0.92)';
          ctx.fillText(workspaceName.toUpperCase(), pad, topSafe + 28);
        }
      }
    };

    render();
    return () => {
      cancelled = true;
    };
  }, [spec, photoAsset, logoAsset, workspaceName]);

  const handleDownload = (mime: 'image/png' | 'image/jpeg') => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ext = mime === 'image/png' ? 'png' : 'jpg';
    const dataUrl = canvas.toDataURL(mime, 0.94);
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `rupa-studio-${entryId}.${ext}`;
    a.click();
    onNotify(`Exported high-resolution ${ext.toUpperCase()} (${spec.width}×${spec.height}).`);
  };

  const handleSaveAndAttach = async () => {
    setSaving(true);
    try {
      const canvas = canvasRef.current;
      let renderedAssetId: string | undefined;

      if (canvas) {
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob((b) => resolve(b), 'image/png')
        );
        if (blob) {
          const fd = new FormData();
          fd.append('file', blob, `studio-artwork-${entryId}.png`);
          fd.append('title', `${spec.textLayers.headline.slice(0, 40)} — Artwork`);
          fd.append(
            'aspectRatio',
            spec.width === spec.height
              ? '1:1'
              : spec.height > spec.width * 1.6
              ? '9:16'
              : spec.height > spec.width
              ? '4:5'
              : '16:9'
          );
          const up = await apiRequest<{ asset: ApiAsset }>(
            `/api/workspaces/${workspaceId}/assets`,
            { method: 'POST', body: fd }
          );
          renderedAssetId = up.asset.id;
        }
      }

      const finalSpec = { ...spec, checks: liveChecks };
      await apiRequest(`/api/workspaces/${workspaceId}/studio/entries/${entryId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          graphicSpec: finalSpec,
          ...(renderedAssetId ? { renderedAssetId } : {}),
        }),
      });
      await onSaved(finalSpec, renderedAssetId);
      onNotify('Saved layered graphic design and exported PNG into Content Bank.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save artwork.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div className="w-full max-w-6xl rounded-[28px] bg-[#101014] border border-[#292936] p-6 space-y-5 shadow-2xl my-auto">
        {/* Top Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#1E1E27]">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#EE4216]/20 border border-[#EE4216]/40 flex items-center justify-center text-[#FF7652]">
              <Palette className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-white">
                Rupa Graphics Studio · Layered Artwork Editor
              </h3>
              <p className="text-xs text-zinc-400">
                Destination: <strong className="text-white">{destinationLabel}</strong> · Supplied photos and workspace logo remain on separate editable layers.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => handleDownload('image/png')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#1A1A22] hover:bg-[#252532] border border-[#2D2D3B] text-xs font-bold text-white"
            >
              <Download className="w-3.5 h-3.5 text-[#4ADE80]" /> PNG
            </button>
            <button
              type="button"
              onClick={() => handleDownload('image/jpeg')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#1A1A22] hover:bg-[#252532] border border-[#2D2D3B] text-xs font-bold text-white"
            >
              <Download className="w-3.5 h-3.5 text-[#F5C518]" /> JPEG
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSaveAndAttach}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#EE4216] hover:bg-[#FF5226] text-white text-xs font-extrabold"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Exporting & Saving…' : 'Save & Export to Draft'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl bg-[#1B1B24] text-zinc-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left: High-DPI Live Canvas Preview + Preflight Checks */}
          <div className="lg:col-span-6 space-y-4">
            <div className="rounded-2xl bg-[#070709] border border-[#23232D] p-4 flex items-center justify-center">
              <canvas
                ref={canvasRef}
                className="max-h-[470px] max-w-full rounded-xl shadow-2xl border border-white/10"
              />
            </div>

            {/* Live Preflight Quality Checks */}
            <div className="rounded-2xl bg-[#15151C] border border-[#252530] p-4 space-y-2">
              <p className="text-xs font-extrabold text-white flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[#F5C518]" />
                Design QA Preflight Checks
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {liveChecks.map((chk) => (
                  <div
                    key={chk.code}
                    className={`rounded-xl px-3 py-2 border text-[11px] flex items-start gap-2 ${
                      chk.passed
                        ? 'bg-[#4ADE80]/10 border-[#4ADE80]/25 text-zinc-200'
                        : chk.severity === 'blocker'
                        ? 'bg-[#EE4216]/12 border-[#EE4216]/40 text-[#FF8968]'
                        : 'bg-[#F5C518]/10 border-[#F5C518]/30 text-[#FDE047]'
                    }`}
                  >
                    {chk.passed ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#4ADE80] shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    )}
                    <div>
                      <p className="font-bold text-white">{chk.label}</p>
                      <p className="opacity-85 leading-snug">{chk.detail}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Right: Layer Controls, Layout, Typography, Photo Crop & Logo */}
          <div className="lg:col-span-6 space-y-4 max-h-[640px] overflow-y-auto pr-1">
            {/* Layout & Export Size */}
            <div className="rounded-2xl bg-[#15151C] border border-[#252530] p-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
                  Starting Layout
                </label>
                <select
                  value={spec.layoutId}
                  onChange={(e) =>
                    setSpec((s) => ({ ...s, layoutId: e.target.value as StudioLayoutId }))
                  }
                  className="w-full rounded-xl bg-[#101014] border border-[#2A2A36] px-3 py-2 text-xs font-semibold text-white"
                >
                  {LAYOUT_OPTIONS.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
                  Channel Export Size
                </label>
                <select
                  value={`${spec.width}x${spec.height}`}
                  onChange={(e) => {
                    const chosen = EXPORT_PRESETS.find(
                      (p) => `${p.width}x${p.height}` === e.target.value
                    );
                    if (!chosen) return;
                    setSpec((s) => ({
                      ...s,
                      width: chosen.width,
                      height: chosen.height,
                      exportPresetLabel: chosen.label,
                    }));
                  }}
                  className="w-full rounded-xl bg-[#101014] border border-[#2A2A36] px-3 py-2 text-xs font-semibold text-white"
                >
                  {EXPORT_PRESETS.map((p) => (
                    <option key={p.label} value={`${p.width}x${p.height}`}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Editable Layers Visibility Bar */}
            <div className="rounded-2xl bg-[#15151C] border border-[#252530] p-4 space-y-2">
              <p className="text-xs font-bold text-white flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-[#EE4216]" /> Layers
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                {[
                  {
                    label: 'Photo',
                    on: spec.photoLayer.visible,
                    toggle: () =>
                      setSpec((s) => ({
                        ...s,
                        photoLayer: { ...s.photoLayer, visible: !s.photoLayer.visible },
                      })),
                  },
                  {
                    label: 'Shapes',
                    on: spec.shapeLayer.visible,
                    toggle: () =>
                      setSpec((s) => ({
                        ...s,
                        shapeLayer: { ...s.shapeLayer, visible: !s.shapeLayer.visible },
                      })),
                  },
                  {
                    label: 'Text',
                    on: spec.textLayers.visible,
                    toggle: () =>
                      setSpec((s) => ({
                        ...s,
                        textLayers: { ...s.textLayers, visible: !s.textLayers.visible },
                      })),
                  },
                  {
                    label: 'Logo',
                    on: spec.logoLayer.visible,
                    toggle: () =>
                      setSpec((s) => ({
                        ...s,
                        logoLayer: { ...s.logoLayer, visible: !s.logoLayer.visible },
                      })),
                  },
                ].map((layer) => (
                  <button
                    key={layer.label}
                    type="button"
                    onClick={layer.toggle}
                    className={`flex items-center justify-between px-3 py-2 rounded-xl border font-bold ${
                      layer.on
                        ? 'bg-[#1D1D28] border-[#38384A] text-white'
                        : 'bg-[#101014] border-[#22222C] text-zinc-500'
                    }`}
                  >
                    <span>{layer.label}</span>
                    {layer.on ? <Eye className="w-3.5 h-3.5 text-[#4ADE80]" /> : <EyeOff className="w-3.5 h-3.5" />}
                  </button>
                ))}
              </div>
            </div>

            {/* Text Layer Controls */}
            <div className="rounded-2xl bg-[#15151C] border border-[#252530] p-4 space-y-3">
              <p className="text-xs font-bold text-white">Typography Layers</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
                    Eyebrow Tag
                  </label>
                  <input
                    value={spec.textLayers.eyebrow}
                    onChange={(e) =>
                      setSpec((s) => ({
                        ...s,
                        textLayers: { ...s.textLayers, eyebrow: e.target.value },
                      }))
                    }
                    className="w-full rounded-xl bg-[#101014] border border-[#2A2A36] px-3 py-1.5 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
                    Date / Time / Venue Line
                  </label>
                  <input
                    value={spec.textLayers.metaLine}
                    onChange={(e) =>
                      setSpec((s) => ({
                        ...s,
                        textLayers: { ...s.textLayers, metaLine: e.target.value },
                      }))
                    }
                    className="w-full rounded-xl bg-[#101014] border border-[#2A2A36] px-3 py-1.5 text-xs text-white"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
                  Headline
                </label>
                <input
                  value={spec.textLayers.headline}
                  onChange={(e) =>
                    setSpec((s) => ({
                      ...s,
                      textLayers: { ...s.textLayers, headline: e.target.value },
                    }))
                  }
                  className="w-full rounded-xl bg-[#101014] border border-[#2A2A36] px-3 py-2 text-sm font-bold text-white"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
                  Subheadline
                </label>
                <textarea
                  rows={2}
                  value={spec.textLayers.subheadline}
                  onChange={(e) =>
                    setSpec((s) => ({
                      ...s,
                      textLayers: { ...s.textLayers, subheadline: e.target.value },
                    }))
                  }
                  className="w-full rounded-xl bg-[#101014] border border-[#2A2A36] px-3 py-1.5 text-xs text-white"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
                    CTA Badge
                  </label>
                  <input
                    value={spec.textLayers.ctaLabel}
                    onChange={(e) =>
                      setSpec((s) => ({
                        ...s,
                        textLayers: { ...s.textLayers, ctaLabel: e.target.value },
                      }))
                    }
                    className="w-full rounded-xl bg-[#101014] border border-[#2A2A36] px-3 py-1.5 text-xs text-white"
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
                      BG
                    </label>
                    <input
                      type="color"
                      value={spec.backgroundColor}
                      onChange={(e) =>
                        setSpec((s) => ({ ...s, backgroundColor: e.target.value }))
                      }
                      className="w-full h-8 rounded-lg bg-transparent cursor-pointer"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
                      Accent
                    </label>
                    <input
                      type="color"
                      value={spec.accentColor}
                      onChange={(e) =>
                        setSpec((s) => ({ ...s, accentColor: e.target.value }))
                      }
                      className="w-full h-8 rounded-lg bg-transparent cursor-pointer"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
                      Highlight
                    </label>
                    <input
                      type="color"
                      value={spec.secondaryColor}
                      onChange={(e) =>
                        setSpec((s) => ({ ...s, secondaryColor: e.target.value }))
                      }
                      className="w-full h-8 rounded-lg bg-transparent cursor-pointer"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Supplied Photo Layer & Focal Crop */}
            <div className="rounded-2xl bg-[#15151C] border border-[#252530] p-4 space-y-3">
              <p className="text-xs font-bold text-white flex items-center gap-1.5">
                <ImageIcon className="w-3.5 h-3.5 text-[#4ADE80]" /> Supplied Photo Layer (Identity Preserved)
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
                    Workspace Photo
                  </label>
                  <select
                    value={spec.photoLayer.assetId || ''}
                    onChange={(e) =>
                      setSpec((s) => ({
                        ...s,
                        photoLayer: {
                          ...s.photoLayer,
                          assetId: e.target.value || null,
                          visible: Boolean(e.target.value),
                        },
                      }))
                    }
                    className="w-full rounded-xl bg-[#101014] border border-[#2A2A36] px-3 py-2 text-xs text-white"
                  >
                    <option value="">None (Brand background only)</option>
                    {imageAssets.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.title} ({a.fileName})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
                    Workspace Logo Asset
                  </label>
                  <select
                    value={spec.logoLayer.assetId || ''}
                    onChange={(e) =>
                      setSpec((s) => ({
                        ...s,
                        logoLayer: {
                          ...s.logoLayer,
                          assetId: e.target.value || null,
                          visible: Boolean(e.target.value),
                        },
                      }))
                    }
                    className="w-full rounded-xl bg-[#101014] border border-[#2A2A36] px-3 py-2 text-xs text-white"
                  >
                    <option value="">Typographic Lockup (No logo image)</option>
                    {imageAssets.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.title} ({a.fileName})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3 text-[10px] text-zinc-400">
                <label>
                  Crop X ({spec.photoLayer.cropX}%)
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={spec.photoLayer.cropX}
                    onChange={(e) =>
                      setSpec((s) => ({
                        ...s,
                        photoLayer: { ...s.photoLayer, cropX: Number(e.target.value) },
                      }))
                    }
                    className="w-full mt-1"
                  />
                </label>
                <label>
                  Crop Y ({spec.photoLayer.cropY}%)
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={spec.photoLayer.cropY}
                    onChange={(e) =>
                      setSpec((s) => ({
                        ...s,
                        photoLayer: { ...s.photoLayer, cropY: Number(e.target.value) },
                      }))
                    }
                    className="w-full mt-1"
                  />
                </label>
                <label>
                  Zoom ({spec.photoLayer.zoom.toFixed(1)}×)
                  <input
                    type="range"
                    min={10}
                    max={18}
                    value={Math.round(spec.photoLayer.zoom * 10)}
                    onChange={(e) =>
                      setSpec((s) => ({
                        ...s,
                        photoLayer: { ...s.photoLayer, zoom: Number(e.target.value) / 10 },
                      }))
                    }
                    className="w-full mt-1"
                  />
                </label>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
