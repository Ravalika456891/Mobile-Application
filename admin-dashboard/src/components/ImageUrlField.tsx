import React, { useEffect, useState } from 'react';
import { ImageValidationResponse, validateImageUrlApi } from '../services/adminApi';

const BLOCKED_EXTENSIONS = /\.(svg|html?|xhtml|js|mjs|cjs|php|exe|sh|pdf|zip|xml|json)$/i;

export function checkClientImageUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null; // empty allowed (optional)
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return 'Enter a valid absolute HTTPS image URL (e.g. https://...).';
  }
  if (parsed.protocol !== 'https:') {
    return 'Only HTTPS image URLs are allowed.';
  }
  if (parsed.username || parsed.password) {
    return 'Image URL must not include embedded credentials.';
  }
  if (BLOCKED_EXTENSIONS.test(parsed.pathname || '')) {
    return 'Unsupported file type. Use JPEG, PNG, WebP, GIF, or AVIF.';
  }
  return null;
}

interface ImageUrlFieldProps {
  label: string;
  value: string;
  originalValue?: string;
  onChange: (nextUrl: string) => void;
  placeholder?: string;
  useBackendValidation?: boolean;
  onValidationChange?: (isValid: boolean, error: string | null) => void;
}

export const ImageUrlField: React.FC<ImageUrlFieldProps> = ({
  label,
  value,
  originalValue,
  onChange,
  placeholder = 'https://images.unsplash.com/photo-...?w=600&auto=format&fit=crop&q=80',
  useBackendValidation = true,
  onValidationChange,
}) => {
  const [checking, setChecking] = useState(false);
  const [previewState, setPreviewState] = useState<'idle' | 'loaded' | 'error'>('idle');
  const [dimensions, setDimensions] = useState<string | null>(null);
  const [serverCheck, setServerCheck] = useState<ImageValidationResponse | null>(null);

  const trimmed = value.trim();
  const formatError = checkClientImageUrl(trimmed);

  useEffect(() => {
    setPreviewState('idle');
    setDimensions(null);
    setServerCheck(null);
  }, [trimmed]);

  useEffect(() => {
    if (!onValidationChange) return;
    if (formatError) {
      onValidationChange(false, formatError);
    } else if (serverCheck && !serverCheck.valid) {
      onValidationChange(false, serverCheck.error || 'Image URL failed validation.');
    } else if (previewState === 'error') {
      onValidationChange(false, 'Image preview failed to load in browser.');
    } else {
      onValidationChange(true, null);
    }
  }, [formatError, serverCheck, previewState, onValidationChange]);

  const handleVerify = async () => {
    if (!trimmed) return;
    if (formatError) return;
    if (!useBackendValidation) {
      setServerCheck({ valid: previewState === 'loaded', url: trimmed, error: previewState === 'error' ? 'Preview failed to load.' : undefined });
      return;
    }
    setChecking(true);
    try {
      const res = await validateImageUrlApi(trimmed);
      setServerCheck(res);
    } catch (err: unknown) {
      setServerCheck({
        valid: false,
        url: trimmed,
        reachable: false,
        error: (err as { message?: string })?.message || 'Unable to verify image URL right now.',
      });
    } finally {
      setChecking(false);
    }
  };

  const clearingExisting = Boolean(originalValue && originalValue.trim() && !trimmed);

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <label className="text-xs font-bold text-slate-600">{label}</label>
        <div className="flex items-center gap-2">
          {originalValue && originalValue.trim() && originalValue.trim() !== trimmed && (
            <button
              type="button"
              onClick={() => onChange(originalValue.trim())}
              className="text-[11px] font-bold text-slate-500 hover:text-slate-800 underline"
            >
              Restore Previous
            </button>
          )}
          {trimmed && (
            <button
              type="button"
              onClick={() => onChange('')}
              className="text-[11px] font-bold text-rose-600 hover:text-rose-800"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      <div className="flex gap-3 items-start">
        <div className="w-20 h-20 rounded-xl border border-slate-200 bg-slate-50 overflow-hidden shrink-0 flex items-center justify-center">
          {trimmed && !formatError ? (
            <img
              key={trimmed}
              src={trimmed}
              alt="Preview"
              onLoad={(e) => {
                setPreviewState('loaded');
                setDimensions(`${e.currentTarget.naturalWidth}×${e.currentTarget.naturalHeight}`);
              }}
              onError={() => {
                setPreviewState('error');
                setDimensions(null);
              }}
              className={`w-full h-full object-cover ${previewState === 'error' ? 'hidden' : ''}`}
            />
          ) : null}
          {(!trimmed || formatError || previewState === 'error') && (
            <span className="text-[10px] font-bold text-slate-400 text-center px-1">
              {previewState === 'error' ? 'Broken URL' : formatError ? 'Invalid URL' : 'No Image'}
            </span>
          )}
        </div>

        <div className="flex-1 space-y-1.5 min-w-0">
          <div className="flex gap-2">
            <input
              type="url"
              value={value}
              onChange={(e) => onChange(e.target.value)}
              placeholder={placeholder}
              className={`flex-1 min-w-0 px-3 py-2 rounded-xl border text-xs ${
                formatError || serverCheck?.valid === false || previewState === 'error'
                  ? 'border-rose-300 bg-rose-50/40'
                  : serverCheck?.valid || previewState === 'loaded'
                  ? 'border-emerald-300 bg-emerald-50/20'
                  : 'border-slate-200'
              }`}
            />
            <button
              type="button"
              disabled={!trimmed || Boolean(formatError) || checking}
              onClick={handleVerify}
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-extrabold text-slate-700 disabled:opacity-40 whitespace-nowrap"
            >
              {checking ? 'Checking...' : 'Check URL'}
            </button>
          </div>

          {formatError && (
            <p className="text-[11px] font-semibold text-rose-600">{formatError}</p>
          )}
          {!formatError && clearingExisting && (
            <p className="text-[11px] font-semibold text-amber-700">
              Clearing this field will keep or remove the existing verified image depending on backend setting. Click &quot;Restore Previous&quot; to preserve it.
            </p>
          )}
          {!formatError && serverCheck?.valid && (
            <p className="text-[11px] font-semibold text-emerald-700">
              Verified on Azure · HTTP {serverCheck.statusCode || 200}
              {serverCheck.contentType ? ` · ${serverCheck.contentType}` : ''}
              {dimensions ? ` · ${dimensions}px` : ''}
            </p>
          )}
          {!formatError && serverCheck && !serverCheck.valid && (
            <p className="text-[11px] font-semibold text-rose-600">
              {serverCheck.error || 'Image URL could not be verified.'}
            </p>
          )}
          {!formatError && !serverCheck && previewState === 'loaded' && (
            <p className="text-[11px] font-semibold text-emerald-700">
              Preview loaded{dimensions ? ` (${dimensions}px)` : ''} · Click &quot;Check URL&quot; to verify MIME type on Azure.
            </p>
          )}
          {!formatError && !serverCheck && previewState === 'error' && (
            <p className="text-[11px] font-semibold text-rose-600">
              Preview failed to load. Check that this HTTPS URL points to a public image file.
            </p>
          )}
          <p className="text-[10px] text-slate-400">
            JPEG, PNG, WebP, GIF, or AVIF over HTTPS. Updates sync to the customer app without rebuilding.
          </p>
        </div>
      </div>
    </div>
  );
};
