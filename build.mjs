import fs from 'fs';
import path from 'path';
import yaml from 'js-yaml';
import nunjucks from 'nunjucks';

const ROOT = path.dirname(new URL(import.meta.url).pathname);
const TEMPLATE_DIR = path.join(ROOT, 'templates');
const OUTPUT_DIR = path.join(ROOT, 'output');

// Collaborator slug → display name mapping. The site repo owns this data; the
// CV reads it so the two never disagree. Two candidate locations because this
// repo is checked out in two places: standalone (~/Writing/cv, so the site is
// two levels up) and as the site's own submodule at src/data/cv, where the
// file sits in the parent directory.
const collaboratorCandidates = [
  path.join(ROOT, '..', '..', 'Websites', 'sjtSite', 'src', 'data', 'collaborators.json'),
  path.join(ROOT, '..', 'collaborators.json'),
];

let collaborators = {};
let collaboratorSource = null;
for (const candidate of collaboratorCandidates) {
  if (fs.existsSync(candidate)) {
    collaborators = JSON.parse(fs.readFileSync(candidate, 'utf8'));
    collaboratorSource = candidate;
    break;
  }
}

// A local collaborators.json layers on top for anyone the site doesn't know
// about. It MERGES rather than replaces: replacing meant a single local entry
// silently discarded every other name, leaving them to the title-cased-slug
// fallback below ("Rémi Coulon" → "Remi Coulon", "Diaaeldin Taha" → "Dia Taha").
const localCollabPath = path.join(ROOT, 'collaborators.json');
if (fs.existsSync(localCollabPath)) {
  collaborators = { ...collaborators, ...JSON.parse(fs.readFileSync(localCollabPath, 'utf8')) };
}

if (!collaboratorSource) {
  console.warn('[cv] No shared collaborators.json found; names will fall back to their slugs.');
}

function slugToName(slug) {
  if (collaborators[slug]) return collaborators[slug].name;
  // Fallback: title-case the slug
  return slug.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

// Read a YAML file from data/
const DATA_DIR = path.join(ROOT, 'data');
function loadYaml(filename) {
  const filePath = path.join(DATA_DIR, filename);
  return yaml.load(fs.readFileSync(filePath, 'utf8'));
}

// Escape LaTeX special characters
function texEscape(str) {
  if (typeof str !== 'string') return str;
  return str
    .replace(/\\/g, '\\textbackslash{}')
    .replace(/&/g, '\\&')
    .replace(/#/g, '\\#')
    .replace(/\$/g, '\\$')
    .replace(/%/g, '\\%')
    .replace(/_/g, '\\_')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}')
    .replace(/~/g, '\\textasciitilde{}')
    .replace(/\^/g, '\\textasciicircum{}');
}

// Recursively escape all string values in an object/array
function escapeData(data) {
  if (typeof data === 'string') return texEscape(data);
  if (Array.isArray(data)) return data.map(escapeData);
  if (data && typeof data === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(data)) {
      out[k] = escapeData(v);
    }
    return out;
  }
  return data;
}

// Resolve collaborator/coauthor slugs to display names BEFORE escaping
function resolveCollaborators(data) {
  if (Array.isArray(data)) return data.map(resolveCollaborators);
  if (data && typeof data === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(data)) {
      if ((k === 'collaborators' || k === 'coauthors') && Array.isArray(v)) {
        out[k] = v.map(slugToName);
      } else {
        out[k] = resolveCollaborators(v);
      }
    }
    return out;
  }
  return data;
}

// Load all data
let data = {
  appointments: loadYaml('appointments.yaml'),
  instituteVisits: loadYaml('institute-visits.yaml'),
  education: loadYaml('education.yaml'),
  publications: loadYaml('publications.yaml'),
  invited: loadYaml('invited.yaml'),
  inProgress: loadYaml('in-progress.yaml'),
  exhibitions: loadYaml('exhibitions.yaml'),
  film: loadYaml('film.yaml'),
  featuredWork: loadYaml('featured-work.yaml'),
  courseNotes: loadYaml('course-notes.yaml'),
  teaching: loadYaml('teaching.yaml'),
  colloquia: loadYaml('colloquia.yaml'),
  publicLectures: loadYaml('public-lectures.yaml'),
  researchTalks: loadYaml('research-talks.yaml'),
  service: loadYaml('service.yaml'),
  mentoring: loadYaml('mentoring.yaml'),
  refereeing: loadYaml('refereeing.yaml'),
  awards: loadYaml('awards.yaml'),
  software: loadYaml('software.yaml'),
  languages: loadYaml('languages.yaml'),
  intros: loadYaml('intros.yaml'),
};

// Convert markdown links [text](url) → \href{url}{text}. Runs AFTER escaping,
// so authors can write inline links in any field (intros, details, notes, …).
function linkify(data) {
  if (typeof data === 'string') {
    return data.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '\\href{$2}{$1}');
  }
  if (Array.isArray(data)) return data.map(linkify);
  if (data && typeof data === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(data)) out[k] = linkify(v);
    return out;
  }
  return data;
}

// CV date (month + year). Auto-set to the build date; hardcode a string here
// instead if you'd rather pin it (e.g. data.date = 'July 2026').
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];
const now = new Date();
data.date = `${MONTHS[now.getMonth()]} ${now.getFullYear()}`;

// Mark @@...@@ as Claude-authored placeholder text → \claude{} (bright red).
function claudify(data) {
  if (typeof data === 'string') {
    return data.replace(/@@([\s\S]+?)@@/g, '\\claude{$1}');
  }
  if (Array.isArray(data)) return data.map(claudify);
  if (data && typeof data === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(data)) out[k] = claudify(v);
    return out;
  }
  return data;
}

// Resolve slugs → names, then escape for LaTeX, then wire up inline links/markers
data = resolveCollaborators(data);
data = escapeData(data);
data = linkify(data);
data = claudify(data);

// Configure Nunjucks with custom delimiters to avoid LaTeX brace conflicts
const env = new nunjucks.Environment(
  new nunjucks.FileSystemLoader(TEMPLATE_DIR),
  { autoescape: false, tags: {
    blockStart: '<%',
    blockEnd: '%>',
    variableStart: '<<',
    variableEnd: '>>',
    commentStart: '<#',
    commentEnd: '#>',
  }}
);

// Render
const tex = env.render('cv.tex.njk', data);

// Write output
fs.mkdirSync(OUTPUT_DIR, { recursive: true });
const outPath = path.join(OUTPUT_DIR, 'cv.tex');
fs.writeFileSync(outPath, tex);
console.log(`Generated ${outPath}`);
