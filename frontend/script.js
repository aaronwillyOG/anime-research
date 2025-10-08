class AnimeResearchPlatform {
    constructor() {
        this.apiBase = 'http://localhost:3000/api';
        this.currentTorrent = null;
        this.init();
    }

    init() {
        this.bindEvents();
        this.loadPopularAnime();
    }

    bindEvents() {
        // Search functionality
        document.getElementById('searchBtn').addEventListener('click', () => this.search());
        document.getElementById('searchInput').addEventListener('keypress', (e) => {
            if (e.key === 'Enter') this.search();
        });

        // Modal functionality
        document.querySelector('.close').addEventListener('click', () => this.hideModal());
        document.getElementById('cancelBtn').addEventListener('click', () => this.hideModal());
        document.getElementById('streamBtn').addEventListener('click', () => this.startStreaming());

        // Close modal when clicking outside
        document.getElementById('torrentModal').addEventListener('click', (e) => {
            if (e.target.id === 'torrentModal') this.hideModal();
        });
    }

    async search() {
        const query = document.getElementById('searchInput').value.trim();
        if (!query) return;

        this.showLoading();
        this.clearResults();

        try {
            const response = await fetch(`${this.apiBase}/search?query=${encodeURIComponent(query)}`);
            const data = await response.json();

            if (data.success) {
                this.displayResults(data.data);
            } else {
                this.showError('Search failed: ' + data.error);
            }
        } catch (error) {
            this.showError('Search error: ' + error.message);
        } finally {
            this.hideLoading();
        }
    }

    async loadPopularAnime() {
        try {
            const response = await fetch(`${this.apiBase}/popular`);
            const data = await response.json();

            if (data.success) {
                this.displayPopularAnime(data.data);
            }
        } catch (error) {
            console.error('Failed to load popular anime:', error);
        }
    }

    displayResults(torrents) {
        const container = document.getElementById('searchResults');
        
        if (torrents.length === 0) {
            container.innerHTML = '<p class="no-results">No torrents found. Try a different search term.</p>';
            return;
        }

        container.innerHTML = torrents.map(torrent => `
            <div class="torrent-card" data-magnet="${encodeURIComponent(torrent.magnet)}">
                <div class="torrent-title">${this.escapeHtml(torrent.title)}</div>
                <div class="torrent-meta">
                    <span>${torrent.source}</span>
                    <span class="quality-badge">${torrent.quality}</span>
                </div>
                <div class="torrent-meta">
                    <span>${torrent.size}</span>
                    <span>${torrent.date}</span>
                </div>
                <div class="torrent-stats">
                    <div class="stat seeders">
                        <i class="fas fa-arrow-up"></i>
                        ${torrent.seeders} seeders
                    </div>
                    <div class="stat leechers">
                        <i class="fas fa-arrow-down"></i>
                        ${torrent.leechers} leechers
                    </div>
                </div>
                ${torrent.episode ? `<div class="torrent-meta">Episode ${torrent.episode}</div>` : ''}
            </div>
        `).join('');

        // Add click listeners to torrent cards
        container.querySelectorAll('.torrent-card').forEach(card => {
            card.addEventListener('click', () => this.showTorrentInfo(card.dataset.magnet));
        });
    }

    displayPopularAnime(popularData) {
        const container = document.getElementById('popularAnime');
        
        container.innerHTML = popularData.map(anime => `
            <div class="anime-section">
                <h3>${this.escapeHtml(anime.title)}</h3>
                <div class="results-grid">
                    ${anime.torrents.slice(0, 3).map(torrent => `
                        <div class="torrent-card" data-magnet="${encodeURIComponent(torrent.magnet)}">
                            <div class="torrent-title">${this.escapeHtml(torrent.title)}</div>
                            <div class="torrent-meta">
                                <span class="quality-badge">${torrent.quality}</span>
                                <span>${torrent.size}</span>
                            </div>
                            <div class="torrent-stats">
                                <div class="stat seeders">
                                    <i class="fas fa-arrow-up"></i>
                                    ${torrent.seeders} seeders
                                </div>
                            </div>
                        </div>
                    `).join('')}
                </div>
            </div>
        `).join('');

        // Add click listeners
        container.querySelectorAll('.torrent-card').forEach(card => {
            card.addEventListener('click', () => this.showTorrentInfo(card.dataset.magnet));
        });
    }

    async showTorrentInfo(magnetUri) {
        this.currentTorrent = decodeURIComponent(magnetUri);
        
        try {
            const response = await fetch(`${this.apiBase}/torrent/${encodeURIComponent(this.currentTorrent)}`);
            const data = await response.json();

            if (data.success) {
                this.displayTorrentInfo(data.data);
                this.showModal();
            } else {
                this.showError('Failed to get torrent info');
            }
        } catch (error) {
            this.showError('Error fetching torrent info: ' + error.message);
        }
    }

    // In the showTorrentInfo method, update the display:
displayTorrentInfo(torrentInfo) {
    const container = document.getElementById('torrentInfo');
    
    let filesHtml = '';
    if (torrentInfo.isBundle) {
        filesHtml = `
            <div class="bundle-warning">
                <i class="fas fa-exclamation-triangle"></i>
                This is a bundle containing ${torrentInfo.totalFiles} files
            </div>
            <h5>Video Files (${torrentInfo.videoFileCount}):</h5>
            <div class="files-list bundle-files">
                ${torrentInfo.videoFiles.map((file, index) => `
                    <div class="file-item video-file" data-file-index="${file.originalIndex}">
                        <div class="file-name">${this.escapeHtml(file.name)}</div>
                        <div class="file-size">${this.formatBytes(file.length)}</div>
                        <button class="select-file-btn" data-index="${file.originalIndex}">
                            <i class="fas fa-play"></i> Stream This File
                        </button>
                    </div>
                `).join('')}
            </div>
        `;
    } else {
        filesHtml = `
            <h5>Files:</h5>
            <div class="files-list">
                ${torrentInfo.files.map((file, index) => `
                    <div class="file-item ${file.isVideo ? 'video-file' : ''}">
                        <div class="file-name">${this.escapeHtml(file.name)}</div>
                        <div class="file-size">${this.formatBytes(file.length)}</div>
                    </div>
                `).join('')}
            </div>
        `;
    }
    
    container.innerHTML = `
        <div class="torrent-info">
            <h4>${this.escapeHtml(torrentInfo.name)}</h4>
            <div class="info-grid">
                <div class="info-item">
                    <strong>Total Size:</strong> ${this.formatBytes(torrentInfo.totalLength)}
                </div>
                <div class="info-item">
                    <strong>Files:</strong> ${torrentInfo.totalFiles} ${torrentInfo.isBundle ? '(Bundle)' : ''}
                </div>
                <div class="info-item">
                    <strong>Video Files:</strong> ${torrentInfo.videoFileCount}
                </div>
                <div class="info-item">
                    <strong>Peers:</strong> ${torrentInfo.peers}
                </div>
                <div class="info-item">
                    <strong>Progress:</strong> ${(torrentInfo.progress * 100).toFixed(1)}%
                </div>
            </div>
            ${filesHtml}
        </div>
    `;

    // Add event listeners for bundle file selection
    if (torrentInfo.isBundle) {
        container.querySelectorAll('.select-file-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const fileIndex = parseInt(e.target.dataset.index);
                this.startStreamingWithFile(fileIndex);
            });
        });
    }
}

// New method for bundle file selection
async startStreaming() {
    if (!this.currentTorrent) return;

    try {
        const response = await fetch(`${this.apiBase}/stream`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ magnet: this.currentTorrent, fileIndex: 0 })
        });

        const data = await response.json();

        if (data.success) {
            // Open streaming page WITH magnet link
            const streamUrl = `player.html?streamUrl=${encodeURIComponent(data.streamUrl)}&magnet=${encodeURIComponent(this.currentTorrent)}&title=${encodeURIComponent('Research Stream')}&fileIndex=0`;
            window.open(streamUrl, '_blank');
            this.hideModal();
        } else {
            this.showError('Streaming failed: ' + data.error);
        }
    } catch (error) {
        this.showError('Streaming error: ' + error.message);
    }
}

async startStreamingWithFile(fileIndex = 0) {
    if (!this.currentTorrent) return;

    try {
        const response = await fetch(`${this.apiBase}/stream`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ 
                magnet: this.currentTorrent, 
                fileIndex: fileIndex 
            })
        });

        const data = await response.json();

        if (data.success) {
            // Open streaming page WITH magnet link and file index
            const streamUrl = `player.html?streamUrl=${encodeURIComponent(data.streamUrl)}&magnet=${encodeURIComponent(this.currentTorrent)}&title=${encodeURIComponent('Research Stream')}&fileIndex=${fileIndex}`;
            window.open(streamUrl, '_blank');
            this.hideModal();
        } else {
            this.showError('Streaming failed: ' + data.error);
        }
    } catch (error) {
        this.showError('Streaming error: ' + error.message);
    }
}

    showModal() {
        document.getElementById('torrentModal').classList.remove('hidden');
    }

    hideModal() {
        document.getElementById('torrentModal').classList.add('hidden');
    }

    showLoading() {
        document.getElementById('loading').classList.remove('hidden');
    }

    hideLoading() {
        document.getElementById('loading').classList.add('hidden');
    }

    clearResults() {
        document.getElementById('searchResults').innerHTML = '';
    }

    showError(message) {
        const container = document.getElementById('searchResults');
        container.innerHTML = `<div class="error-message">${message}</div>`;
    }

    escapeHtml(unsafe) {
        return unsafe
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
    }

    formatBytes(bytes) {
        if (bytes === 0) return '0 Bytes';
        const k = 1024;
        const sizes = ['Bytes', 'KB', 'MB', 'GB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
    }
}

// Player page functionality
class ResearchPlayer {
    constructor() {
        this.video = document.getElementById('videoPlayer');
        this.init();
    }

    init() {
        const urlParams = new URLSearchParams(window.location.search);
        const streamUrl = urlParams.get('streamUrl');
        const title = urlParams.get('title');

        if (streamUrl && this.video) {
            document.title = `${title} - Research Player`;
            this.video.src = `http://localhost:3000${streamUrl}`;
            
            this.video.addEventListener('error', (e) => {
                console.error('Video error:', e);
                alert('Streaming failed. The torrent may be unavailable or taking too long to load.');
            });

            this.video.addEventListener('loadstart', () => {
                console.log('Starting video load...');
            });

            this.video.addEventListener('canplay', () => {
                console.log('Video can start playing');
            });
        }
    }
}

// Initialize appropriate class based on page
if (document.getElementById('searchInput')) {
    // Main page
    document.addEventListener('DOMContentLoaded', () => {
        new AnimeResearchPlatform();
    });
} else if (document.getElementById('videoPlayer')) {
    // Player page
    document.addEventListener('DOMContentLoaded', () => {
        new ResearchPlayer();
    });
}