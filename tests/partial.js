// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

/**
 * A report with only the fields that a test is about.
 * @param {any} parts
 * @returns {import('@nxf/pave-core').ScanReport}
 */
export function partialReport(parts) {
  return parts;
}

/**
 * An issue with only the fields that a test is about.
 * @param {any} parts
 * @returns {import('@nxf/pave-core').Issue}
 */
export function partialIssue(parts) {
  return parts;
}
