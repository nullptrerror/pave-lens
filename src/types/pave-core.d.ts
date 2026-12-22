// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

declare module '@nxf/pave-core' {
  export interface Bounds {
    left: number;
    bottom: number;
    right: number;
    top: number;
  }

  export interface ElementSnippet {
    kind: string;
    svg?: string | null;
    imageData?: string | null;
    text?: string | null;
  }

  export interface Occurrence {
    pageNumber?: number | null;
    bounds?: Bounds | null;
    context?: string | null;
    snippet?: ElementSnippet | null;
  }

  export interface Issue {
    id: string;
    caption?: string;
    status: string;
    standards?: string[];
    /** Standards clauses behind the rule, most specific first. */
    references?: string[];
    /** Every occurrence; `occurrences` can list fewer in a very large report. */
    occurrenceCount?: number;
    pages?: Record<string, number>;
    documentOccurrences?: number;
    occurrences?: Occurrence[];
  }

  export interface ProfileCounts {
    passed: number;
    warned: number;
    failed: number;
  }

  export interface ProfileResult {
    status: string;
    counts?: ProfileCounts;
  }

  export interface ScanReport {
    schemaVersion?: string;
    document: {
      fileName: string;
      pages: number;
      sizeBytes?: number;
      path?: string;
    };
    scan?: {
      status?: string;
      /** False when part of the document could not be checked; `errors` says which. */
      engineCompleted?: boolean;
      durationSeconds?: number;
      errors?: string[];
    };
    results?: {
      pdfua?: ProfileResult;
      wcag?: ProfileResult;
      quality?: ProfileResult;
      [key: string]: ProfileResult | undefined;
    };
    issues: Issue[];
  }

  export interface PageLeaf {
    k: number;
    b: [number, number, number, number];
    ar: number;
    c: [number, number, number];
    a?: number;
    fs?: number;
    bd?: number;
    len?: number;
    up?: number;
    dg?: number;
    bl?: number;
    st?: number;
    fl?: number;
  }

  export interface PageLeaves {
    page: number;
    mediaBox: [number, number, number, number];
    cropBox: [number, number, number, number];
    rotation: number;
    leafCount: number;
    leaves: PageLeaf[];
  }

  export interface PageLeavesDocument {
    pageCount: number;
    pages: PageLeaves[];
  }

  export default function init(input?: unknown): Promise<unknown>;
  export function scan_pdf(pdfBytes: Uint8Array, fileName?: string): ScanReport;
  export function scan_pdf_json(pdfBytes: Uint8Array, fileName?: string): string;
  export function extract_page_leaves(
    pdfBytes: Uint8Array,
    pageIndex?: number,
    maxPages?: number,
  ): PageLeavesDocument;
  export function extract_page_leaves_json(
    pdfBytes: Uint8Array,
    pageIndex?: number,
    maxPages?: number,
  ): string;
}

declare module 'pdfjs-dist/build/pdf.worker.mjs?url' {
  const workerUrl: string;
  export default workerUrl;
}
