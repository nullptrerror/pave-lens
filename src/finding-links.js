// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

// The addresses that connect the viewer with the pages about its findings.

/**
 * The page about a finding, such as `/findings/figure-alt` for `figure-alt/missing`. There is a rule
 * for each type of element in the wrong place, such as `nesting-H1`, but one page for all of them.
 * @param {string} id
 */
export const pageOfFinding = (id) => `/findings/${id.split('/')[0].replace(/^nesting-.*/, 'nesting')}`;

/** The address that opens an example file of the website in the viewer. @param {string} name */
export const linkToExample = (name) => `/?example=${name}`;

/**
 * The example file that the address of the viewer asks for. It is only ever one of this website,
 * never a file from somewhere else.
 * @param {string} search such as `?example=figure-no-alt`
 */
export function exampleOf(search) {
  const name = new URLSearchParams(search).get('example');
  if (!name || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name)) return null;
  return { fileName: `${name}.pdf`, address: `/examples/${name}.pdf` };
}
