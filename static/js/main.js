/**
 * Point d'entrée de l'interface.
 *
 * Rôle : relier index.html à la scène 3D (3dmodel/scene.js) et à l'API Django.
 * Aucun framework : on sélectionne les éléments et on écoute leurs événements.
 */

import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createTardigradeScene } from '../3dmodel/scene.js';

const $ = (id) => document.getElementById(id);

const state = {
  proteinTimer: 0,
  proteinAbort: null,
};

// La scène est créée tout de suite : elle affiche le fond et gère le survol
// pendant que les données arrivent. En cas d'échec WebGL, on affiche l'erreur.
let scene = null;
try {
  scene = createTardigradeScene($('scene'));
} catch (error) {
  showError(error.message);
}

// --- Panneaux --------------------------------------------------------------

/** Panneaux internes à la page (le menu de gauche ouvre d'autres pages). */
const PANEL_IDS = ['search-panel', 'about'];

/** Ferme tous les panneaux (et la fiche) sauf celui passé en argument. */
function closePanels(except) {
  for (const id of PANEL_IDS) {
    if (id !== except) $(id).hidden = true;
  }
  closeDetails();
}

function openPanel(id) {
  closePanels(id);
  $(id).hidden = false;

  if (id === 'search-panel') {
    const input = $('protein-search');
    input.focus();
    input.select();
    scheduleProteinSearch(input.value);
  }
}

function closePanel(id) {
  $(id).hidden = true;
}

// --- Recherche -------------------------------------------------------------

const openSearch = () => openPanel('search-panel');
const closeSearch = () => closePanel('search-panel');

// --- Protéines (API Django) ------------------------------------------------

function scheduleProteinSearch(term) {
  clearTimeout(state.proteinTimer);
  state.proteinAbort?.abort();
  state.proteinTimer = setTimeout(() => searchProteins(term), 250);
}

async function searchProteins(term) {
  const controller = new AbortController();
  state.proteinAbort = controller;

  try {
    const response = await fetch(`/api/proteins/?q=${encodeURIComponent(term)}`, {
      signal: controller.signal,
    });
    if (!response.ok) throw new Error('The Django protein API is unreachable.');
    const data = await response.json();
    renderProteins(data.results, term);
  } catch (error) {
    if (error.name === 'AbortError') return;
    renderProteins([], term, error.message);
  }
}

function renderProteins(results, term, errorMessage) {
  const container = $('protein-results');
  const note = $('proteins-note');
  container.replaceChildren();

  if (errorMessage) {
    note.textContent = `${errorMessage} Start the site with “python manage.py runserver”.`;
    return;
  }

  if (!results.length) {
    note.textContent = term
      ? 'No protein matches this name in the database.'
      : 'Type a protein name — results come from the Django API.';
    return;
  }

  note.textContent = `${results.length} protein${results.length > 1 ? 's' : ''} from the Django API.`;

  for (const protein of results) {
    const button = document.createElement('button');
    button.type = 'button';

    const name = document.createElement('span');
    name.textContent = protein.name;

    const description = document.createElement('span');
    description.className = 'description';
    description.textContent = protein.description || '';

    const copy = document.createElement('span');
    copy.className = 'result-copy';
    copy.append(name);
    if (description.textContent) copy.append(description);

    const hint = document.createElement('span');
    hint.className = 'hint';
    hint.textContent = protein.uniprot_id || '';

    button.append(copy, hint);
    button.addEventListener('click', () => showProtein(protein));
    container.append(button);
  }
}

// --- Fiches ----------------------------------------------------------------

function openDetails({ kind, title, description, meta, sections = [], link }) {
  closePanels();

  $('detail-kind').textContent = kind;
  $('detail-title').textContent = title;
  $('detail-description').textContent = description;

  renderMeta($('detail-meta'), meta);
  renderSections($('detail-sections'), sections);

  const linkElement = $('detail-link');
  if (link) {
    linkElement.href = link.href;
    linkElement.textContent = link.label;
    linkElement.hidden = false;
  } else {
    linkElement.hidden = true;
  }

  $('details').hidden = false;
}

function closeDetails() {
  $('details').hidden = true;
}

function renderMeta(host, meta) {
  host.replaceChildren();
  for (const [term, value] of meta) {
    const group = document.createElement('div');
    const dt = document.createElement('dt');
    const dd = document.createElement('dd');
    dt.textContent = term;
    dd.textContent = value;
    group.append(dt, dd);
    host.append(group);
  }
}

/** Sections structurées : liste de { title, entries: [[term, text], …] }. */
function renderSections(host, sections) {
  host.replaceChildren();
  for (const section of sections) {
    const block = document.createElement('section');
    block.className = 'detail-section';

    const heading = document.createElement('h3');
    heading.textContent = section.title;

    const list = document.createElement('ul');
    for (const [term, text] of section.entries) {
      const item = document.createElement('li');
      if (term) {
        const label = document.createElement('strong');
        label.textContent = term;
        item.append(label);
        if (text) item.append(`: ${text}`);
      } else {
        item.textContent = text;
      }
      list.append(item);
    }

    block.append(heading, list);
    host.append(block);
  }
  host.hidden = sections.length === 0;
}

function showProtein(protein) {
  openDetails({
    kind: 'Protein · Django database',
    title: protein.name,
    description: protein.description,
    meta: [
      ['UniProt', protein.uniprot_id || '—'],
      ['Weight', protein.molecular_weight_kda ? `${Math.round(protein.molecular_weight_kda)} kDa` : '—'],
    ],
    link: protein.uniprot_id
      ? { href: `https://www.uniprot.org/uniprotkb/${protein.uniprot_id}`, label: 'UniProt entry ↗' }
      : null,
  });
}

// --- Famille de protéines (API Django) -------------------------------------

/** Charge les familles une seule fois : la liste et les cartes partagent la même réponse. */
let familiesCache = null;

async function fetchFamilies() {
  if (familiesCache) return familiesCache;
  const response = await fetch('/api/family/');
  if (!response.ok) throw new Error('The Django family API is unreachable.');
  const { family } = await response.json();
  // Le fichier mélange deux formes : une famille encapsulée sous `protein_family`, et des familles à plat.
  familiesCache = family.map((entry) => entry.protein_family ?? entry);
  return familiesCache;
}

/** Liste les familles dans le panneau de recherche ; un clic ouvre la fiche. */
async function showFamilies() {
  closePanels('search-panel');
  $('search-panel').hidden = false;
  const container = $('protein-results');
  const note = $('proteins-note');
  container.replaceChildren();
  note.textContent = 'Loading families from the Django API…';

  try {
    const families = await fetchFamilies();

    note.textContent = `${families.length} protein families from the Django API.`;
    for (const info of families) {
      const button = document.createElement('button');
      button.type = 'button';

      const name = document.createElement('span');
      name.textContent = info.acronym;

      const description = document.createElement('span');
      description.className = 'description';
      description.textContent = info.full_name;

      const copy = document.createElement('span');
      copy.className = 'result-copy';
      copy.append(name, description);

      button.append(copy);
      button.addEventListener('click', () => showFamilyDetails(info));
      container.append(button);
    }
  } catch (error) {
    note.textContent = `${error.message} Start the site with “python manage.py runserver”.`;
  }
}

function familySections(info) {
  const mechanism = info.mechanism || {};
  const sections = [];

  if (info.characteristics?.length) {
    sections.push({
      title: 'Characteristics',
      entries: info.characteristics.map((item) => [item.property, item.description]),
    });
  }

  const mechanismEntries = [];
  if (mechanism.protection_mode) mechanismEntries.push(['Protection', mechanism.protection_mode]);
  if (mechanism.reversibility) mechanismEntries.push(['Reversibility', mechanism.reversibility]);
  if (mechanism.example_proteins?.length) {
    mechanismEntries.push(['Example proteins', mechanism.example_proteins.join(', ')]);
  }
  if (mechanismEntries.length) {
    sections.push({ title: 'Mechanism details', entries: mechanismEntries });
  }

  if (info.applications?.length) {
    sections.push({
      title: 'Applications & research',
      entries: info.applications.map((item) => [item.field, item.goal]),
    });
  }

  return sections;
}

function showFamilyDetails(info) {
  const mechanism = info.mechanism || {};

  openDetails({
    kind: 'Protein family · Django data',
    title: `${info.acronym} — ${info.full_name}`,
    description: info.main_function,
    meta: [
      ['Origin', info.source_organism],
      ['Species', (info.studied_species || []).join(', ')],
      ['Mechanism', mechanism.process],
    ],
    sections: familySections(info),
    link: null,
  });
}

// --- Carrousel des familles ------------------------------------------------

let activeFamilyIndex = 0;
let familyFocusLock = 0;
let familyCoverTrigger = null;

/** Centre la pochette `index` ; les autres s'écartent en éventail. */
function focusFamilyCover(index, force = false) {
  const cards = [...$('family-deck-cards').children];
  if (!cards.length) return;

  const next = Math.min(cards.length - 1, Math.max(0, index));
  if (!force && next === activeFamilyIndex) return;

  activeFamilyIndex = next;
  // Les cartes bougent sous le curseur : on ignore le survol pendant le glissement.
  familyFocusLock = performance.now() + 480;

  cards.forEach((card, i) => {
    card.dataset.offset = String(Math.max(-3, Math.min(3, i - next)));
    card.setAttribute('aria-current', i === next ? 'true' : 'false');
    card.tabIndex = i === next ? 0 : -1;
  });
}

/** Déplie la pochette en grand format, sans quitter la scène 3D. */
function openFamilyCover(info) {
  const mechanism = info.mechanism || {};
  familyCoverTrigger = document.activeElement;

  closePanels();
  $('family-expanded-title').textContent = `${info.acronym} — ${info.full_name}`;
  $('family-expanded-description').textContent = info.main_function;
  renderMeta($('family-expanded-meta'), [
    ['Origin', info.source_organism],
    ['Species', (info.studied_species || []).join(', ')],
    ['Mechanism', mechanism.process],
  ]);
  renderSections($('family-expanded-body'), familySections(info));

  $('family-expanded').hidden = false;
  $('family-expanded-close').focus();
}

function closeFamilyCover() {
  if ($('family-expanded').hidden) return;
  $('family-expanded').hidden = true;

  if (!$('family-deck').hidden && familyCoverTrigger instanceof HTMLElement) {
    familyCoverTrigger.focus();
  }
  familyCoverTrigger = null;
}

/**
 * Carrousel « cover flow » des familles, affiché dans la vue « Proteins ».
 * La pochette survolée glisse au centre ; un clic la déplie en grand format.
 */
async function renderFamilyDeck() {
  const container = $('family-deck-cards');
  const note = $('family-deck-note');

  try {
    const families = await fetchFamilies();
    container.replaceChildren();

    families.forEach((info, index) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'family-cover';
      card.dataset.offset = String(index);
      card.setAttribute('aria-label', `${info.acronym} — ${info.full_name}: open family card`);
      card.setAttribute('aria-current', index === 0 ? 'true' : 'false');

      const inner = document.createElement('span');
      inner.className = 'family-cover-inner';

      for (const [className, text] of [
        ['family-cover-acronym', info.acronym],
        ['family-cover-name', info.full_name],
        ['family-cover-summary', info.main_function],
        ['family-cover-species', (info.studied_species || []).join(' · ')],
      ]) {
        const element = document.createElement('span');
        element.className = className;
        element.textContent = text;
        inner.append(element);
      }

      card.append(inner);

      card.addEventListener('mouseenter', () => {
        if (performance.now() < familyFocusLock) return;
        focusFamilyCover(index);
      });
      card.addEventListener('focus', () => focusFamilyCover(index));
      card.addEventListener('click', () => openFamilyCover(info));
      card.addEventListener('keydown', (event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        const target = activeFamilyIndex + (event.key === 'ArrowRight' ? 1 : -1);
        focusFamilyCover(target);
        container.children[activeFamilyIndex]?.focus();
      });

      container.append(card);
    });

    focusFamilyCover(0, true);
    note.hidden = true;
  } catch (error) {
    note.textContent = `${error.message} Start the site with “python manage.py runserver”.`;
  }
}

// --- Contrôles 3D ----------------------------------------------------------

function setActiveView(view) {
  document.querySelectorAll('[data-view]').forEach((button) => {
    const active = button.dataset.view === view;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
}

function setRotate(on) {
  scene?.setRotate(on);
  const button = $('rotate-toggle');
  button.classList.toggle('active', on);
  button.setAttribute('aria-pressed', String(on));
  button.textContent = on ? '⏸' : '⟳';
}

function setTardigradeVisible(visible) {
  $('model-toggle').setAttribute('aria-checked', String(visible));
  scene?.setTardigradeVisible(visible);
  // Les familles ne sont visibles qu'en vue « Proteins ».
  $('family-deck').hidden = visible;
  if (visible) closeFamilyCover();
}

/** Unité affichée à droite de chaque curseur du dock. */
const SLIDER_UNITS = { temperature: '°C', hydration: '%' };

function updateSliderOutput(inputId, outputId) {
  const value = $(inputId).value;
  $(outputId).textContent = `${value}${SLIDER_UNITS[inputId] ?? ''}`;
}

function resetStudio() {
  setTardigradeVisible(true);
  for (const id of ['temperature', 'hydration']) {
    $(id).value = '0';
    updateSliderOutput(id, `${id}-value`);
  }
  setActiveView('three-quarter');
  setRotate(false);
  scene?.reset();
  closePanels();
}

// --- Événements ------------------------------------------------------------

$('search-toggle').addEventListener('click', () => {
  if ($('search-panel').hidden) openSearch();
  else closeSearch();
});
$('search-close').addEventListener('click', closeSearch);
$('family-toggle').addEventListener('click', showFamilies);

$('protein-search').addEventListener('input', (event) => scheduleProteinSearch(event.target.value));

$('model-toggle').addEventListener('click', () => {
  setTardigradeVisible($('model-toggle').getAttribute('aria-checked') !== 'true');
});
for (const id of ['temperature', 'hydration']) {
  $(id).addEventListener('input', () => updateSliderOutput(id, `${id}-value`));
}

document.querySelectorAll('[data-view]').forEach((button) => {
  button.addEventListener('click', () => {
    scene?.setView(button.dataset.view);
    setActiveView(button.dataset.view);
    setRotate(false);
  });
});

$('rotate-toggle').addEventListener('click', () => {
  setRotate($('rotate-toggle').getAttribute('aria-pressed') !== 'true');
});

$('reset-view').addEventListener('click', resetStudio);
$('reset-dock').addEventListener('click', resetStudio);
$('detail-close').addEventListener('click', closeDetails);
$('family-expanded-close').addEventListener('click', closeFamilyCover);
$('family-expanded').addEventListener('click', (event) => {
  if (event.target === $('family-expanded')) closeFamilyCover();
});

$('about-toggle').addEventListener('click', () => {
  if ($('about').hidden) openPanel('about');
  else closePanel('about');
});
$('about-close').addEventListener('click', () => closePanel('about'));

$('error-reload').addEventListener('click', () => location.reload());

document.addEventListener('keydown', (event) => {
  const typing = event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement;

  if (event.key === '/' && !typing) {
    event.preventDefault();
    openSearch();
  }

  if (event.key === 'Escape') {
    closePanels();
    closeFamilyCover();
  }
});

// --- Démarrage -------------------------------------------------------------

async function boot() {
  try {
    if (!scene) return;
    $('loading-detail').textContent = 'Loading the 3D model…';
    const gltf = await new GLTFLoader().loadAsync('/static/3dmodel/water_bear.glb');
    scene.setModel(gltf.scene);

    $('loading').hidden = true;
  } catch (error) {
    showError(error.message);
  }
}

function showError(message) {
  $('loading').hidden = true;
  $('error-message').textContent = message;
  $('error').hidden = false;
}

boot();
renderFamilyDeck();
