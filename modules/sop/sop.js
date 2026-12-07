/* ============================================================
   Barracks SOP — renders the full SOP text and provides a simple
   client-side keyword search over it. No search library; the
   corpus is small enough that a plain tokenized AND-match over a
   flattened index is fast and dependency-free.
   Relies on window.Barracks (assets/js/core.js).
   ============================================================ */

(function () {
  "use strict";

  const B = window.Barracks;
  const el = B.el;
  const escapeHtml = B.escapeHtml;

  const searchInput = document.getElementById("sopSearch");
  const searchHint = document.getElementById("sopSearchHint");
  const resultsList = document.getElementById("sopResults");
  const outline = document.getElementById("sopOutline");
  const browse = document.getElementById("sopBrowse");
  const topics = document.getElementById("sopTopics");
  const sourceDocEl = document.getElementById("sopSourceDoc");

  // Flat search index: one entry per searchable chunk (a section's intro
  // text, or a single bullet item within it) so search results can point
  // at the specific line that matched, not just the whole section.
  let searchIndex = [];

  function headingTag(depth) {
    return "h" + Math.min(depth + 2, 6); // top-level sections render as h3
  }

  // Recursively renders one SOP node (and its children) into the outline,
  // and pushes searchable chunks (heading/text/each item) into the index
  // with a breadcrumb trail so results can show "Standards > Fire Safety".
  function renderNode(node, depth, breadcrumb) {
    const wrap = el("section", "sop-node");
    wrap.id = node.id;

    const h = el(headingTag(depth));
    h.className = "sop-heading";
    h.textContent = node.heading;
    wrap.appendChild(h);

    const trail = breadcrumb ? `${breadcrumb} > ${node.heading}` : node.heading;

    if (node.text) {
      const p = el("p", null, node.text);
      wrap.appendChild(p);
      searchIndex.push({ anchor: node.id, breadcrumb: trail, text: node.text });
    }

    if (node.items && node.items.length) {
      const ul = el("ul", "sop-item-list");
      node.items.forEach((item) => {
        const li = el("li", null, item);
        ul.appendChild(li);
        searchIndex.push({ anchor: node.id, breadcrumb: trail, text: item });
      });
      wrap.appendChild(ul);
    }

    if (node.children && node.children.length) {
      node.children.forEach((child) => {
        wrap.appendChild(renderNode(child, depth + 1, trail));
      });
    }

    return wrap;
  }

  // Wraps a top-level section in a collapsed <details> so the page opens
  // as a short list of section names instead of the whole SOP at once.
  // The section keeps its id so search results can still jump to it.
  function fold(title, contentEl) {
    const details = el("details", "fold");
    const summary = el("summary", null, title);
    details.appendChild(summary);
    const body = el("div", "fold-body");
    body.appendChild(contentEl);
    details.appendChild(body);
    return details;
  }

  // A top-level section's heading moves into the fold's summary, so the
  // body would repeat it; hide the inner copy from view (but keep it for
  // screen readers inside the opened section).
  function foldSection(sectionEl, title) {
    const h = sectionEl.querySelector(".sop-heading");
    if (h) h.classList.add("visually-hidden");
    return fold(title, sectionEl);
  }

  function renderBuildings(buildings) {
    if (!buildings || !buildings.list || !buildings.list.length) return null;

    const wrap = el("section", "sop-node");
    wrap.id = "sop-buildings";

    const h = el("h3", "sop-heading");
    h.textContent = "Annex B/D: Barracks buildings by unit";
    wrap.appendChild(h);

    if (buildings.note) {
      const p = el("p", null, buildings.note);
      wrap.appendChild(p);
    }

    if (buildings.areaMapImage) {
      const fig = el("figure", "sop-annex-figure");
      const img = el("img");
      img.src = buildings.areaMapImage;
      img.alt = "Annex D — CPB Barracks Area of Responsibility map";
      img.loading = "lazy";
      fig.appendChild(img);
      const cap = el("figcaption", null, "Annex D — CPB Barracks Area of Responsibility");
      fig.appendChild(cap);
      wrap.appendChild(fig);
    }

    const grid = el("div", "sop-building-grid");
    buildings.list.forEach((b) => {
      const card = el("div", "sop-building-card");

      const label = el("div", "sop-building-label");
      label.innerHTML = `<strong>Bldg ${escapeHtml(b.building)}</strong> — ${escapeHtml(b.unit)}`;
      card.appendChild(label);

      if (b.placardImage) {
        const img = el("img");
        img.src = b.placardImage;
        img.alt = `Annex B name placard — Building ${b.building}, ${b.unit}`;
        img.loading = "lazy";
        card.appendChild(img);
      }

      grid.appendChild(card);
      searchIndex.push({
        anchor: "sop-buildings",
        breadcrumb: "Barracks Buildings by Unit",
        text: `Building ${b.building} — ${b.unit}`,
      });
    });
    wrap.appendChild(grid);

    return wrap;
  }

  function highlight(text, tokens) {
    let html = escapeHtml(text);
    tokens.forEach((t) => {
      if (!t) return;
      const re = new RegExp("(" + t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")", "ig");
      html = html.replace(re, "<mark>$1</mark>");
    });
    return html;
  }

  function runSearch(query) {
    const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);

    if (tokens.length === 0) {
      resultsList.hidden = true;
      resultsList.innerHTML = "";
      searchHint.textContent = "";
      browse.hidden = false;
      return;
    }

    const matches = searchIndex.filter((chunk) => {
      const haystack = (chunk.breadcrumb + " " + chunk.text).toLowerCase();
      return tokens.every((t) => haystack.includes(t));
    });

    resultsList.hidden = false;
    browse.hidden = true;

    if (matches.length === 0) {
      searchHint.textContent = "";
      resultsList.innerHTML = `<li class="empty-state">Nothing matches "${escapeHtml(query)}". Try one word, like "guest" or "quiet", or browse the sections below.</li>`;
      browse.hidden = false;
      return;
    }

    searchHint.textContent = `${matches.length} result${matches.length === 1 ? "" : "s"}`;
    resultsList.innerHTML = matches
      .slice(0, 40)
      .map(
        (m) => `
        <li class="sop-result">
          <a href="#${escapeHtml(m.anchor)}" class="sop-result-link" data-anchor="${escapeHtml(m.anchor)}">
            <span class="sop-result-breadcrumb">${escapeHtml(m.breadcrumb)}</span>
            <span class="sop-result-text">${highlight(m.text, tokens)}</span>
          </a>
        </li>`
      )
      .join("");
  }

  resultsList.addEventListener("click", (e) => {
    const link = e.target.closest(".sop-result-link");
    if (!link) return;
    e.preventDefault();
    const target = document.getElementById(link.dataset.anchor);
    browse.hidden = false;
    if (target) {
      const parentFold = target.closest("details");
      if (parentFold) parentFold.open = true;
      target.classList.add("sop-flash");
      target.scrollIntoView({ behavior: "smooth", block: "start" });
      setTimeout(() => target.classList.remove("sop-flash"), 1600);
    }
  });

  searchInput.addEventListener("input", () => runSearch(searchInput.value));

  topics.addEventListener("click", (e) => {
    const chip = e.target.closest(".topic-chip");
    if (!chip) return;
    searchInput.value = chip.textContent.toLowerCase();
    runSearch(searchInput.value);
    searchInput.scrollIntoView({ block: "start" });
  });

  B.fetchJson("sop.json")
    .then((data) => {
      sourceDocEl.textContent = data.sourceDoc || "";

      outline.innerHTML = "";
      searchIndex = [];

      if (data.references && data.references.length) {
        const refWrap = el("section", "sop-node");
        refWrap.id = "sop-references";
        const h = el("h3", "sop-heading");
        h.textContent = "1. References";
        refWrap.appendChild(h);
        const ul = el("ul", "sop-item-list");
        data.references.forEach((ref) => {
          const li = el("li", null, ref);
          ul.appendChild(li);
          searchIndex.push({ anchor: "sop-references", breadcrumb: "References", text: ref });
        });
        refWrap.appendChild(ul);
        outline.appendChild(foldSection(refWrap, "1. References"));
      }

      (data.sections || []).forEach((section) => {
        outline.appendChild(foldSection(renderNode(section, 1, ""), section.heading));
      });

      const buildingsEl = renderBuildings(data.buildings);
      if (buildingsEl) outline.appendChild(foldSection(buildingsEl, "Annex B/D: Barracks buildings by unit"));
    })
    .catch((err) => {
      // Serving from disk (file://) also lands here; see the README.
      outline.innerHTML = `<p class="empty-state">Couldn't load the SOP (${escapeHtml(err.message)}). Check your connection and reload.</p>`;
    });
})();
