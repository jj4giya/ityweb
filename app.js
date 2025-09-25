(function () {
  const THEME_DARK = 'dark';
  const THEME_LIGHT = 'light';
  const CSV_NEEDS_QUOTES = /[", ]/;

  const state = {
    currentSort: 'default',
    followingData: {},
    followingOrder: [],
    followersSet: new Set(),
    notFollowingBack: [],
    zipFile: null,
  };

  const els = {};

  function cacheElements() {
    els.themeToggle = document.getElementById('theme-toggle');
    els.sortDropdown = document.getElementById('sort-dropdown');
    els.processBtn = document.getElementById('process-btn');
    els.downloadBtn = document.getElementById('download-csv');
    els.summary = document.getElementById('results-summary');
    els.accountList = document.getElementById('account-list');
    els.zipInput = document.getElementById('zip-input');
    els.zipName = document.getElementById('zip-name');
    els.dropzone = document.getElementById('dropzone');
  }

  function readStoredTheme() {
    try {
      return localStorage.getItem('theme');
    } catch (error) {
      console.warn('localStorage unavailable, defaulting to dark theme.', error);
      return null;
    }
  }

  function writeStoredTheme(value) {
    try {
      localStorage.setItem('theme', value);
    } catch (error) {
      console.warn('localStorage unavailable, theme will not persist.', error);
    }
  }

  function loadInitialTheme() {
    const saved = readStoredTheme();
    if (saved === THEME_LIGHT || saved === THEME_DARK) {
      return saved;
    }
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) {
      return THEME_LIGHT;
    }
    return THEME_DARK;
  }

  function updateThemeToggleLabel(theme) {
    if (!els.themeToggle) {
      return;
    }
    const nextIcon = theme === THEME_DARK ? '☀️' : '🌙';
    const nextLabel = theme === THEME_DARK ? 'Switch to light theme' : 'Switch to dark theme';
    els.themeToggle.textContent = nextIcon;
    els.themeToggle.setAttribute('aria-label', nextLabel);
    els.themeToggle.setAttribute('title', nextLabel);
  }

  function applySavedTheme() {
    const theme = loadInitialTheme();
    document.documentElement.setAttribute('data-theme', theme);
    updateThemeToggleLabel(theme);
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute('data-theme') || THEME_DARK;
    const next = current === THEME_DARK ? THEME_LIGHT : THEME_DARK;
    document.documentElement.setAttribute('data-theme', next);
    updateThemeToggleLabel(next);
    writeStoredTheme(next);
  }

  function resetZipInput() {
    if (!els.zipInput) {
      return;
    }
    try {
      els.zipInput.value = '';
    } catch (error) {
      console.warn('Could not reset ZIP input value.', error);
    }
  }

  function setZipFile(file) {
    state.zipFile = file || null;
    if (els.zipName) {
      els.zipName.textContent = file ? file.name : 'Drag & drop ZIP here or click the button below';
    }
    resetZipInput();
  }

  // FIXED: Enhanced username sanitization to handle URLs
  function sanitizeUsername(name) {
    if (!name) {
      return '';
    }
    let value = name.trim();
    
    // Handle URLs - extract username from Instagram URLs
    if (value.includes('instagram.com/')) {
      // Handle different Instagram URL patterns:
      // https://www.instagram.com/username/
      // https://www.instagram.com/_u/username/
      // instagram.com/username
      const urlMatch = value.match(/instagram\.com\/(?:_u\/)?([^/?&#]+)/i);
      if (urlMatch && urlMatch[1]) {
        value = urlMatch[1];
      }
    }
    
    // Remove @ prefix if present
    if (value.startsWith('@')) {
      value = value.slice(1);
    }
    
    // Clean up any trailing slashes or query parameters
    value = value.replace(/[/?&#].*$/, '');
    
    return value;
  }

  function ensureFollowingEntry(username, dateStr) {
    if (!username) {
      return;
    }
    if (!(username in state.followingData)) {
      state.followingOrder.push(username);
    }
    state.followingData[username] = dateStr || 'N/A';
  }

  function parseFollowingHtml(htmlText) {
    const doc = new DOMParser().parseFromString(htmlText, 'text/html');
    const anchors = Array.from(doc.querySelectorAll('a'));
    for (const anchor of anchors) {
      const href = anchor.getAttribute('href') || '';
      if (!href.includes('instagram.com/')) {
        continue;
      }
      const username = sanitizeUsername(anchor.textContent || '');
      if (!username) {
        continue;
      }
      let dateStr = 'N/A';
      const sibling = anchor.parentElement && anchor.parentElement.nextElementSibling;
      if (sibling && sibling.tagName && sibling.tagName.toLowerCase() === 'div') {
        const text = sibling.textContent ? sibling.textContent.trim() : '';
        if (text) {
          dateStr = text;
        }
      }
      ensureFollowingEntry(username, dateStr);
    }
  }

  function parseFollowersHtml(htmlText) {
    const doc = new DOMParser().parseFromString(htmlText, 'text/html');
    const anchors = Array.from(doc.querySelectorAll('a'));
    for (const anchor of anchors) {
      const href = anchor.getAttribute('href') || '';
      if (!href.includes('instagram.com/')) {
        continue;
      }
      const username = sanitizeUsername(anchor.textContent || '');
      if (!username) {
        continue;
      }
      state.followersSet.add(username);
    }
  }

  function extractStringListRecords(data) {
    const records = [];
    if (!Array.isArray(data)) {
      return records;
    }
    for (const item of data) {
      if (item && Array.isArray(item.string_list_data)) {
        for (const entry of item.string_list_data) {
          if (entry) {
            records.push(entry);
          }
        }
      }
    }
    return records;
  }

  // FIXED: Enhanced username extraction from JSON records
  function extractUsernameFromRecord(record) {
    if (!record) {
      return '';
    }
    
    // Try to get username from value field first
    let username = sanitizeUsername(record.value || '');
    
    // If no username from value, try href
    if (!username && record.href) {
      username = sanitizeUsername(record.href);
    }
    
    return username;
  }

  function formatTimestamp(ts) {
    if (ts === undefined || ts === null || ts === '') {
      return 'N/A';
    }
    let num = Number(ts);
    if (Number.isFinite(num)) {
      if (num < 1000000000000) {
        num *= 1000;
      }
      const date = new Date(num);
      if (!Number.isNaN(date.getTime())) {
        return date.toISOString();
      }
    }
    return typeof ts === 'string' ? ts : 'N/A';
  }

  function parseFollowingJson(text) {
    let data;
    try {
      data = JSON.parse(text);
    } catch (error) {
      console.warn('Could not parse following JSON.', error);
      return;
    }
    for (const rec of extractStringListRecords(data)) {
      const username = extractUsernameFromRecord(rec);
      if (!username) {
        continue;
      }
      const dateStr = formatTimestamp(rec.timestamp);
      ensureFollowingEntry(username, dateStr);
    }
  }

  function parseFollowersJson(text) {
    let data;
    try {
      data = JSON.parse(text);
    } catch (error) {
      console.warn('Could not parse followers JSON.', error);
      return;
    }
    for (const rec of extractStringListRecords(data)) {
      const username = extractUsernameFromRecord(rec);
      if (!username) {
        continue;
      }
      state.followersSet.add(username);
    }
  }

  function baseName(path) {
    const parts = path.split('/');
    return parts[parts.length - 1].toLowerCase();
  }

  function isFollowersLike(name) {
    return (
      (name.includes('followers') && !name.includes('following')) ||
      name.includes('accounts_following_you') ||
      name.includes('people_who_follow_you')
    );
  }

  function isFollowingLike(name) {
    return (
      (name.includes('following') && !name.includes('followers')) ||
      name.includes('accounts_you_follow')
    );
  }

  function detectFollowingContent(htmlText) {
    try {
      const doc = new DOMParser().parseFromString(htmlText, 'text/html');
      return Array.from(doc.querySelectorAll('a')).some(anchor => {
        const sibling = anchor.parentElement && anchor.parentElement.nextElementSibling;
        if (!sibling || !sibling.tagName) {
          return false;
        }
        if (sibling.tagName.toLowerCase() !== 'div') {
          return false;
        }
        return !!(sibling.textContent && sibling.textContent.trim());
      });
    } catch (error) {
      console.warn('Could not detect following content in HTML.', error);
      return false;
    }
  }

  function classifyJsonText(jsonText) {
    let data;
    try {
      data = JSON.parse(jsonText);
    } catch (error) {
      return null;
    }
    const records = extractStringListRecords(data);
    if (!records.length) {
      return null;
    }
    const hasTimestamp = records.some(record => 
      record && 
      record.timestamp !== undefined && 
      record.timestamp !== null && 
      record.timestamp !== ''
    );
    return hasTimestamp ? 'following' : 'followers';
  }

  function computeNotFollowingBack() {
    state.notFollowingBack = Object.keys(state.followingData).filter(username => 
      !state.followersSet.has(username)
    );
  }

  function renderList(usernames) {
    if (!els.accountList) {
      return;
    }
    els.accountList.innerHTML = '';
    usernames.forEach((username, idx) => {
      const li = document.createElement('li');
      const profileUrl = 'https://www.instagram.com/' + encodeURIComponent(username) + '/';
      const dateFollowed = state.followingData[username] || 'N/A';
      li.innerHTML = `
        <span class="account-number">${idx + 1}.</span>
        <a href="${profileUrl}" target="_blank" rel="noopener noreferrer">${username}</a>
        <span class="date-followed">Followed: ${dateFollowed}</span>
      `;
      els.accountList.appendChild(li);
    });
  }

  function updateResultsSummary() {
    if (!els.summary) {
      return;
    }
    const totalFollowing = Object.keys(state.followingData).length;
    const totalFollowers = state.followersSet.size;
    const notFollowingBackCount = state.notFollowingBack.length;
    els.summary.innerHTML = `
      <div class="summary-stat">
        <span class="stat-number">${totalFollowing.toLocaleString()}</span>
        <span class="stat-label">Following</span>
      </div>
      <div class="summary-stat">
        <span class="stat-number">${totalFollowers.toLocaleString()}</span>
        <span class="stat-label">Followers</span>
      </div>
      <div class="summary-stat highlight">
        <span class="stat-number">${notFollowingBackCount.toLocaleString()}</span>
        <span class="stat-label">Not Following Back</span>
      </div>
    `;
  }

  function getSortedUsernames() {
    if (state.currentSort === 'alphabet') {
      return [...state.notFollowingBack].sort();
    } else if (state.currentSort === 'date') {
      return [...state.notFollowingBack].sort((a, b) => {
        const dateA = state.followingData[a] || '';
        const dateB = state.followingData[b] || '';
        return dateB.localeCompare(dateA);
      });
    }
    return [...state.notFollowingBack];
  }

  function updateDisplay() {
    computeNotFollowingBack();
    updateResultsSummary();
    const sorted = getSortedUsernames();
    renderList(sorted);
    if (els.downloadBtn) {
      const hasResults = state.notFollowingBack.length > 0;
      els.downloadBtn.style.display = hasResults ? 'inline-block' : 'none';
      els.downloadBtn.disabled = !hasResults;
    }
  }

  function escapeCSVValue(value) {
    const str = String(value || '').replace(/"/g, '""');
    return CSV_NEEDS_QUOTES.test(str) ? `"${str}"` : str;
  }

  function generateCSVContent() {
    const sorted = getSortedUsernames();
    const headers = ['Username', 'Profile URL', 'Date Followed'];
    const rows = [headers];
    for (const username of sorted) {
      const profileUrl = `https://www.instagram.com/${encodeURIComponent(username)}/`;
      const dateFollowed = state.followingData[username] || 'N/A';
      rows.push([escapeCSVValue(username), escapeCSVValue(profileUrl), escapeCSVValue(dateFollowed)]);
    }
    return rows.map(row => row.join(',')).join('\n');
  }

  function downloadCSV() {
    if (state.notFollowingBack.length === 0) {
      alert('No data to download. Please process a ZIP file first.');
      return;
    }
    
    const content = generateCSVContent();
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'instagram-not-following-back.csv';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  async function processZipFile() {
    if (!state.zipFile) {
      alert('Please select a ZIP file first.');
      return;
    }
    if (!window.JSZip) {
      alert('JSZip library is not loaded.');
      return;
    }
    
    if (els.processBtn) {
      els.processBtn.disabled = true;
      els.processBtn.textContent = 'Processing...';
    }

    try {
      const zip = new JSZip();
      const zipContent = await zip.loadAsync(state.zipFile);
      
      state.followingData = {};
      state.followingOrder = [];
      state.followersSet = new Set();
      
      for (const [path, file] of Object.entries(zipContent.files)) {
        if (file.dir) continue;
        
        const fileName = baseName(path);
        const content = await file.async('string');
        
        if (fileName.endsWith('.html')) {
          if (isFollowingLike(fileName) && detectFollowingContent(content)) {
            parseFollowingHtml(content);
          } else if (isFollowersLike(fileName)) {
            parseFollowersHtml(content);
          } else if (detectFollowingContent(content)) {
            parseFollowingHtml(content);
          } else {
            parseFollowersHtml(content);
          }
        } else if (fileName.endsWith('.json')) {
          const classification = classifyJsonText(content);
          if (classification === 'following' || isFollowingLike(fileName)) {
            parseFollowingJson(content);
          } else if (classification === 'followers' || isFollowersLike(fileName)) {
            parseFollowersJson(content);
          }
        }
      }
      
      updateDisplay();
      
    } catch (error) {
      console.error('Error processing ZIP file:', error);
      alert('Error processing ZIP file: ' + error.message);
    } finally {
      if (els.processBtn) {
        els.processBtn.disabled = false;
        els.processBtn.textContent = 'Process Data';
      }
    }
  }

  function handleFileSelect(event) {
    const file = event.target.files && event.target.files[0];
    if (file) {
      setZipFile(file);
    }
  }

  function handleDrop(event) {
    event.preventDefault();
    event.stopPropagation();
    
    if (els.dropzone) {
      els.dropzone.classList.remove('drag-over');
    }
    
    const files = event.dataTransfer.files;
    if (files && files.length > 0) {
      setZipFile(files[0]);
    }
  }

  function handleDragOver(event) {
    event.preventDefault();
    event.stopPropagation();
    
    if (els.dropzone) {
      els.dropzone.classList.add('drag-over');
    }
  }

  function handleDragLeave(event) {
    event.preventDefault();
    event.stopPropagation();
    
    if (els.dropzone && !els.dropzone.contains(event.relatedTarget)) {
      els.dropzone.classList.remove('drag-over');
    }
  }

  function handleDragEnter(event) {
    event.preventDefault();
    event.stopPropagation();
  }

  function handleDropzoneClick(event) {
    if (event.target === els.dropzone && els.zipInput) {
      els.zipInput.click();
    }
  }

  function handleSortChange() {
    if (!els.sortDropdown) return;
    state.currentSort = els.sortDropdown.value;
    const sorted = getSortedUsernames();
    renderList(sorted);
  }

  function attachEventListeners() {
    if (els.themeToggle) {
      els.themeToggle.addEventListener('click', toggleTheme);
    }
    
    if (els.zipInput) {
      els.zipInput.addEventListener('change', handleFileSelect);
    }
    
    if (els.dropzone) {
      els.dropzone.addEventListener('click', handleDropzoneClick);
      els.dropzone.addEventListener('drop', handleDrop);
      els.dropzone.addEventListener('dragover', handleDragOver);
      els.dropzone.addEventListener('dragenter', handleDragEnter);
      els.dropzone.addEventListener('dragleave', handleDragLeave);
    }
    
    if (els.processBtn) {
      els.processBtn.addEventListener('click', processZipFile);
    }
    
    if (els.downloadBtn) {
      els.downloadBtn.addEventListener('click', downloadCSV);
    }
    
    if (els.sortDropdown) {
      els.sortDropdown.addEventListener('change', handleSortChange);
    }

    ['dragenter', 'dragover', 'dragleave', 'drop'].forEach(eventName => {
      document.addEventListener(eventName, (e) => {
        if (!els.dropzone || !els.dropzone.contains(e.target)) {
          e.preventDefault();
          e.stopPropagation();
        }
      });
    });
  }

  function init() {
    cacheElements();
    applySavedTheme();
    attachEventListeners();
    
    if (els.zipName) {
      els.zipName.textContent = 'Drag & drop ZIP here or click the button below';
    }
    if (els.downloadBtn) {
      els.downloadBtn.style.display = 'none';
      els.downloadBtn.disabled = true;
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
