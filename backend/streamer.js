const WebTorrent = require('webtorrent');
const parseTorrent = require('parse-torrent');

class TorrentStreamer {
    constructor() {
        this.client = new WebTorrent();
        this.streams = new Map();
        this.torrentCache = new Map();
        this.setupClient();
    }

    setupClient() {
        this.client.on('error', (err) => {
            console.error('WebTorrent client error:', err);
        });

        setInterval(() => {
            this.cleanupOldTorrents();
        }, 60000);

        console.log('WebTorrent client initialized');
    }

    // Simple MKV detection for embedded subtitles
    async detectEmbeddedSubtitles(file) {
        console.log(`🔍 Checking for embedded subtitles in: ${file.name}`);
        
        // Only check MKV files
        if (!file.name.toLowerCase().endsWith('.mkv')) {
            console.log('   ❌ Not an MKV file');
            return [];
        }

        console.log('   ✅ MKV file detected - likely contains embedded subtitles');
        
        // For MKV files, provide helpful information
        return [
            {
                type: 'embedded',
                format: 'ass/ssa',
                language: 'multiple',
                name: 'Embedded Soft Subtitles',
                trackIndex: 0,
                description: 'Subtitles are embedded in the MKV file. These cannot be extracted in web streaming.',
                supported: false
            }
        ];
    }

    // Enhanced subtitle detection
    async findRelatedSubtitles(allFiles, videoFileName, videoFile) {
        const subtitles = [];
        
        console.log(`🔍 Looking for subtitles for: ${videoFileName}`);
        
        // 1. Look for external subtitle files
        const externalSubtitles = this.findExternalSubtitles(allFiles, videoFileName);
        subtitles.push(...externalSubtitles);
        
        // 2. Look for embedded subtitles in the video file itself
        if (videoFile) {
            const embeddedSubtitles = await this.detectEmbeddedSubtitles(videoFile);
            subtitles.push(...embeddedSubtitles);
        }
        
        console.log(`📊 Total subtitle sources found: ${subtitles.length}`);
        
        return subtitles;
    }

    // External subtitle detection
    findExternalSubtitles(allFiles, videoFileName) {
        const videoBaseName = this.getFileBaseName(videoFileName);
        const subtitles = [];
        
        console.log(`   Looking for external subtitle files...`);
        
        allFiles.forEach(file => {
            if (this.getFileType(file.name) === 'subtitle') {
                const subBaseName = this.getFileBaseName(file.name);
                
                console.log(`   Checking: ${file.name}`);
                
                // Multiple matching strategies
                const matches = 
                    subBaseName === videoBaseName ||
                    subBaseName.includes(videoBaseName) ||
                    videoBaseName.includes(subBaseName) ||
                    this.subtitleMatchesVideo(subBaseName, videoBaseName);
                
                if (matches) {
                    const language = this.detectSubtitleLanguage(file.name);
                    console.log(`   ✅ MATCH: ${file.name} (${language})`);
                    subtitles.push({
                        name: file.name,
                        language: language,
                        format: file.name.split('.').pop().toLowerCase(),
                        file: file,
                        type: 'external',
                        supported: true
                    });
                } else {
                    console.log(`   ❌ NO MATCH: ${file.name}`);
                }
            }
        });
        
        return subtitles;
    }

    // Helper method to get base filename without extension
    getFileBaseName(filename) {
        return filename.replace(/\.[^/.]+$/, "").toLowerCase();
    }

    // Enhanced subtitle matching
    subtitleMatchesVideo(subName, videoName) {
        // Remove common tags from both names
        const cleanSub = subName.replace(/\[.*?\]|\(.*?\)/g, '').trim();
        const cleanVideo = videoName.replace(/\[.*?\]|\(.*?\)/g, '').trim();
        
        return cleanSub === cleanVideo || 
               cleanSub.includes(cleanVideo) || 
               cleanVideo.includes(cleanSub);
    }

    // Enhanced language detection
    detectSubtitleLanguage(filename) {
        const languagePatterns = {
            'english': ['eng', 'en', 'english', 'us', 'american'],
            'japanese': ['jpn', 'ja', 'japanese', 'jp'],
            'spanish': ['spa', 'es', 'spanish'],
            'french': ['fre', 'fr', 'french'],
            'german': ['ger', 'de', 'german', 'deutsch'],
            'chinese': ['chi', 'zh', 'chinese', 'mandarin'],
            'korean': ['kor', 'ko', 'korean'],
            'russian': ['rus', 'ru', 'russian'],
            'portuguese': ['por', 'pt', 'portuguese'],
            'italian': ['ita', 'it', 'italian'],
            'arabic': ['ara', 'ar', 'arabic']
        };
        
        const lowerName = filename.toLowerCase();
        
        for (const [language, patterns] of Object.entries(languagePatterns)) {
            for (const pattern of patterns) {
                const regex = new RegExp(`\\b${pattern}\\b`, 'i');
                if (regex.test(lowerName)) {
                    return language;
                }
            }
        }
        
        return 'unknown';
    }

    // Smart file selection for bundle torrents
    selectVideoFile(files, requestedIndex = 0) {
        console.log(`Selecting video file from ${files.length} files, requested index: ${requestedIndex}`);
        
        const videoFiles = files.filter((file, index) => {
            const isVideo = this.getFileType(file.name) === 'video';
            if (isVideo) {
                file.actualIndex = index;
            }
            return isVideo;
        });

        console.log(`Found ${videoFiles.length} video files in bundle`);
        
        if (videoFiles.length === 0) {
            if (files[requestedIndex]) {
                files[requestedIndex].actualIndex = requestedIndex;
                return files[requestedIndex];
            }
            return null;
        }

        const selectedFile = videoFiles[requestedIndex] || videoFiles[0];
        console.log(`Selected file: ${selectedFile.name} (index: ${selectedFile.actualIndex})`);
        return selectedFile;
    }

    async createStream(magnetUri, fileIndex = 0) {
        return new Promise((resolve, reject) => {
            console.log('Adding torrent:', magnetUri.substring(0, 100) + '...');
            
            try {
                const parsed = parseTorrent(magnetUri);
                const infoHash = parsed.infoHash;
                
                // Check if torrent already exists
                const existingTorrent = this.client.get(infoHash);
                if (existingTorrent) {
                    console.log('Torrent already exists in client, reusing:', infoHash);
                    this.setupStreamFromExistingTorrent(existingTorrent, fileIndex, resolve, reject);
                    return;
                }

                if (this.torrentCache.has(infoHash)) {
                    console.log('Torrent found in cache:', infoHash);
                    const cachedTorrent = this.torrentCache.get(infoHash);
                    this.setupStreamFromExistingTorrent(cachedTorrent, fileIndex, resolve, reject);
                    return;
                }

                // Add new torrent
                const torrent = this.client.add(magnetUri, { 
                    maxWebConns: 4,
                    destroyStoreOnDestroy: true
                }, async (torrent) => {
                    console.log('New torrent ready:', torrent.name);
                    
                    this.torrentCache.set(infoHash, torrent);

                    if (torrent.files.length === 0) {
                        reject(new Error('No files found in torrent'));
                        return;
                    }

                    const file = this.selectVideoFile(torrent.files, fileIndex);
                    if (!file) {
                        reject(new Error(`No suitable video file found at index ${fileIndex}`));
                        return;
                    }

                    const streamId = this.generateStreamId();
                    
                    // Enhanced subtitle detection including embedded subtitles
                    const subtitleFiles = await this.findRelatedSubtitles(torrent.files, file.name, file);
                    
                    this.streams.set(streamId, {
                        torrent,
                        file,
                        fileIndex: file.actualIndex,
                        infoHash: infoHash,
                        createdAt: Date.now(),
                        isBundle: torrent.files.length > 1,
                        subtitleFiles: subtitleFiles,
                        allFiles: torrent.files
                    });

                    const streamUrl = `/api/stream/${streamId}`;
                    console.log(`Stream created for file: ${file.name}`);
                    console.log(`Found ${subtitleFiles.length} subtitle sources`);
                    
                    resolve(streamUrl);
                });

                torrent.on('error', (err) => {
                    console.error('Torrent error:', err);
                    this.torrentCache.delete(infoHash);
                    reject(err);
                });

                torrent.on('download', (bytes) => {
                    console.log(`Downloaded: ${bytes} bytes, Progress: ${(torrent.progress * 100).toFixed(1)}%`);
                });

                setTimeout(() => {
                    if (!torrent.ready) {
                        console.log('Torrent loading timeout');
                        torrent.destroy();
                        this.torrentCache.delete(infoHash);
                        reject(new Error('Torrent loading timeout (45s)'));
                    }
                }, 45000);

            } catch (error) {
                console.error('Error parsing magnet URI:', error);
                reject(error);
            }
        });
    }

    async setupStreamFromExistingTorrent(torrent, fileIndex, resolve, reject) {
        if (torrent.files.length === 0) {
            reject(new Error('No files found in torrent'));
            return;
        }

        const file = this.selectVideoFile(torrent.files, fileIndex);
        if (!file) {
            reject(new Error(`No suitable video file found at index ${fileIndex}`));
            return;
        }

        const streamId = this.generateStreamId();
        const subtitleFiles = await this.findRelatedSubtitles(torrent.files, file.name, file);
        
        this.streams.set(streamId, {
            torrent,
            file,
            fileIndex: file.actualIndex,
            infoHash: torrent.infoHash,
            createdAt: Date.now(),
            isBundle: torrent.files.length > 1,
            subtitleFiles: subtitleFiles,
            allFiles: torrent.files
        });

        const streamUrl = `/api/stream/${streamId}`;
        console.log('Stream created from existing torrent:', streamUrl);
        resolve(streamUrl);
    }

    // Generate helpful subtitle summary
    generateSubtitleSummary(stream) {
        const embeddedCount = stream.subtitleFiles.filter(s => s.type === 'embedded').length;
        const externalCount = stream.subtitleFiles.filter(s => s.type === 'external').length;
        const supportedCount = stream.subtitleFiles.filter(s => s.supported !== false).length;

        if (embeddedCount > 0 && externalCount === 0) {
            return {
                type: 'embedded_only',
                message: 'This video contains embedded soft subtitles in MKV format.',
                explanation: 'Embedded subtitles cannot be extracted in web streaming. Use a desktop media player to access them.',
                supported: false
            };
        } else if (externalCount > 0) {
            return {
                type: 'external_available', 
                message: `Found ${externalCount} external subtitle file(s).`,
                explanation: 'External subtitle files can be loaded in the web player.',
                supported: true
            };
        } else if (embeddedCount > 0 && externalCount > 0) {
            return {
                type: 'mixed',
                message: `Found ${externalCount} external + ${embeddedCount} embedded subtitle tracks.`,
                explanation: 'External subtitles are available for web streaming.',
                supported: true
            };
        } else {
            return {
                type: 'none',
                message: 'No subtitles found.',
                explanation: 'This torrent does not appear to contain subtitle files.',
                supported: false
            };
        }
    }

    setupStreamRoutes(app) {
        // Stream endpoint
        app.get('/api/stream/:streamId', (req, res) => {
            const { streamId } = req.params;
            const stream = this.streams.get(streamId);

            if (!stream) {
                return res.status(404).send('Stream not found or expired');
            }

            const { file } = stream;
            const range = req.headers.range;

            const contentType = this.getContentType(file.name);
            res.setHeader('Content-Type', contentType);
            res.setHeader('Accept-Ranges', 'bytes');
            res.setHeader('Cache-Control', 'no-cache');

            if (!range) {
                res.setHeader('Content-Length', file.length);
                
                const readStream = file.createReadStream();
                
                readStream.on('error', (err) => {
                    console.error('Stream error:', err.message);
                    if (!res.headersSent) {
                        res.status(500).send('Stream error: ' + err.message);
                    }
                });

                req.on('close', () => {
                    console.log('Client disconnected from stream:', streamId);
                    readStream.destroy();
                });

                readStream.pipe(res);
                return;
            }

            const positions = range.replace(/bytes=/, '').split('-');
            const start = parseInt(positions[0], 10);
            const end = positions[1] ? parseInt(positions[1], 10) : file.length - 1;
            
            if (start >= file.length) {
                res.status(416).setHeader('Content-Range', `bytes */${file.length}`);
                return res.end();
            }

            const chunksize = (end - start) + 1;

            res.writeHead(206, {
                'Content-Range': `bytes ${start}-${end}/${file.length}`,
                'Content-Length': chunksize
            });

            const streamOptions = { start, end };
            const readStream = file.createReadStream(streamOptions);

            readStream.on('error', (err) => {
                console.error('Range stream error:', err.message);
                if (!res.headersSent) {
                    res.status(500).send('Stream error: ' + err.message);
                }
            });

            req.on('close', () => {
                console.log('Client disconnected from range stream:', streamId);
                readStream.destroy();
            });

            readStream.pipe(res);
        });

        // Subtitle stream endpoint
        app.get('/api/stream/:streamId/subtitle/:subtitleIndex', (req, res) => {
            const { streamId, subtitleIndex } = req.params;
            const stream = this.streams.get(streamId);

            if (!stream) {
                return res.status(404).send('Stream not found');
            }

            if (!stream.subtitleFiles || subtitleIndex >= stream.subtitleFiles.length) {
                return res.status(404).send('Subtitle not found');
            }

            const subtitleInfo = stream.subtitleFiles[subtitleIndex];
            
            // Handle embedded subtitles (not supported in web)
            if (subtitleInfo.type === 'embedded') {
                return res.status(400).json({
                    error: 'Embedded subtitles not supported',
                    message: 'Subtitles are embedded in the MKV file and cannot be extracted in web streaming.',
                    suggestion: 'Use a desktop media player like VLC, MPC-HC, or PotPlayer to access embedded subtitles.'
                });
            }

            // Handle external subtitle files
            subtitleInfo.file.getBuffer((err, buffer) => {
                if (err) {
                    console.error('Error reading subtitle file:', err);
                    return res.status(500).send('Error reading subtitle file');
                }

                let subtitleContent = buffer.toString('utf8');
                
                // Convert to WebVTT if needed
                if (subtitleInfo.format === 'srt') {
                    subtitleContent = this.convertSrtToWebVtt(subtitleContent);
                }
                
                // Ensure proper WebVTT format
                if (!subtitleContent.startsWith('WEBVTT')) {
                    subtitleContent = 'WEBVTT\n\n' + subtitleContent;
                }

                res.setHeader('Content-Type', 'text/vtt');
                res.setHeader('Access-Control-Allow-Origin', '*');
                res.setHeader('Cache-Control', 'no-cache');
                res.send(subtitleContent);
            });
        });

        // Enhanced stream info endpoint
        app.get('/api/stream/:streamId/info', (req, res) => {
            const { streamId } = req.params;
            const stream = this.streams.get(streamId);

            if (!stream) {
                return res.status(404).json({ error: 'Stream not found' });
            }

            const subtitleUrls = stream.subtitleFiles.map((sub, index) => {
                const baseInfo = {
                    name: sub.name,
                    language: sub.language,
                    format: sub.format,
                    type: sub.type,
                    supported: sub.supported !== false
                };

                if (sub.type === 'embedded') {
                    return {
                        ...baseInfo,
                        description: sub.description,
                        url: null, // No URL for embedded subtitles
                        warning: 'Embedded subtitles cannot be extracted in web streaming'
                    };
                } else {
                    return {
                        ...baseInfo,
                        url: `/api/stream/${streamId}/subtitle/${index}`
                    };
                }
            });

            const hasEmbeddedSubtitles = stream.subtitleFiles.some(s => s.type === 'embedded');
            const hasExternalSubtitles = stream.subtitleFiles.some(s => s.type === 'external');
            const supportedSubtitles = stream.subtitleFiles.filter(s => s.supported !== false);

            const summary = this.generateSubtitleSummary(stream);

            res.json({
                name: stream.torrent.name,
                fileName: stream.file.name,
                fileIndex: stream.fileIndex,
                progress: stream.torrent.progress,
                downloadSpeed: stream.torrent.downloadSpeed,
                uploadSpeed: stream.torrent.uploadSpeed,
                peers: stream.torrent.numPeers,
                infoHash: stream.infoHash,
                isBundle: stream.isBundle,
                totalFiles: stream.torrent.files.length,
                fileType: this.getFileType(stream.file.name),
                isMkv: stream.file.name.toLowerCase().endsWith('.mkv'),
                subtitles: subtitleUrls,
                hasSubtitles: subtitleUrls.length > 0,
                hasEmbeddedSubtitles: hasEmbeddedSubtitles,
                hasExternalSubtitles: hasExternalSubtitles,
                supportedSubtitles: supportedSubtitles.length,
                summary: summary
            });
        });

        // Bundle file selection endpoint
        app.post('/api/stream/:streamId/select-file', (req, res) => {
            const { streamId } = req.params;
            const { fileIndex } = req.body;
            const stream = this.streams.get(streamId);

            if (!stream) {
                return res.status(404).json({ error: 'Stream not found' });
            }

            if (!stream.isBundle) {
                return res.status(400).json({ error: 'This torrent is not a bundle' });
            }

            if (fileIndex < 0 || fileIndex >= stream.torrent.files.length) {
                return res.status(400).json({ error: 'Invalid file index' });
            }

            const file = stream.torrent.files[fileIndex];
            const subtitleFiles = this.findExternalSubtitles(stream.allFiles, file.name);
            
            stream.file = file;
            stream.fileIndex = fileIndex;
            stream.subtitleFiles = subtitleFiles;

            res.json({
                success: true,
                message: `Now streaming: ${stream.file.name}`,
                fileName: stream.file.name,
                fileIndex: fileIndex,
                subtitles: subtitleFiles
            });
        });

        app.delete('/api/stream/:streamId', (req, res) => {
            const { streamId } = req.params;
            const stream = this.streams.get(streamId);

            if (!stream) {
                return res.status(404).json({ error: 'Stream not found' });
            }

            this.streams.delete(streamId);
            console.log('Stream manually cleaned up:', streamId);
            
            res.json({ success: true, message: 'Stream cleaned up' });
        });

        app.get('/api/torrents/active', (req, res) => {
            const activeTorrents = Array.from(this.torrentCache.entries()).map(([infoHash, torrent]) => ({
                infoHash: infoHash,
                name: torrent.name,
                progress: torrent.progress,
                ready: torrent.ready,
                isBundle: torrent.files.length > 1,
                totalFiles: torrent.files.length,
                files: torrent.files.map(f => ({
                    name: f.name,
                    size: this.formatBytes(f.length),
                    type: this.getFileType(f.name)
                }))
            }));
            res.json(activeTorrents);
        });
    }

    // SRT to WebVTT conversion
    convertSrtToWebVtt(srtContent) {
        let vttContent = 'WEBVTT\n\n';
        
        const blocks = srtContent.trim().split(/\n\s*\n/);
        
        blocks.forEach(block => {
            const lines = block.split('\n').filter(line => line.trim());
            
            if (lines.length >= 3) {
                const timecodeLine = lines[1];
                const textLines = lines.slice(2);
                
                const vttTimecode = timecodeLine
                    .replace(/,/g, '.')
                    .replace(/\s*-->\s*/g, ' --> ');
                
                vttContent += `${vttTimecode}\n`;
                vttContent += textLines.join('\n') + '\n\n';
            }
        });
        
        return vttContent;
    }

    getContentType(filename) {
        const ext = filename.toLowerCase().split('.').pop();
        const contentTypes = {
            'mp4': 'video/mp4',
            'mkv': 'video/x-matroska', 
            'avi': 'video/x-msvideo',
            'mov': 'video/quicktime',
            'wmv': 'video/x-ms-wmv',
            'flv': 'video/x-flv',
            'webm': 'video/webm'
        };
        return contentTypes[ext] || 'video/mp4';
    }

    getFileType(filename) {
        if (!filename) return 'other';
        
        const videoExtensions = ['.mp4', '.mkv', '.avi', '.mov', '.wmv', '.flv', '.webm'];
        const subtitleExtensions = ['.srt', '.vtt', '.ass', '.ssa'];
        const archiveExtensions = ['.zip', '.rar', '.7z'];
        
        const ext = filename.toLowerCase().substring(filename.lastIndexOf('.'));
        
        if (videoExtensions.includes(ext)) return 'video';
        if (subtitleExtensions.includes(ext)) return 'subtitle';
        if (archiveExtensions.includes(ext)) return 'archive';
        return 'other';
    }

    formatBytes(bytes) {
        if (bytes === 0) return '0 Bytes';
        const k = 1024;
        const sizes = ['Bytes', 'KB', 'MB', 'GB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
    }

    generateStreamId() {
        return Math.random().toString(36).substring(2) + Date.now().toString(36);
    }

    cleanupOldTorrents() {
        const now = Date.now();
        const STREAM_MAX_AGE = 30 * 60 * 1000;
        const CACHE_MAX_AGE = 60 * 60 * 1000;

        for (const [streamId, stream] of this.streams.entries()) {
            if (now - stream.createdAt > STREAM_MAX_AGE) {
                this.streams.delete(streamId);
                console.log('Cleaned up old stream:', streamId);
            }
        }

        for (const [infoHash, torrent] of this.torrentCache.entries()) {
            const hasActiveStream = Array.from(this.streams.values()).some(
                stream => stream.infoHash === infoHash
            );
            
            if (!hasActiveStream && now - torrent.createdAt > CACHE_MAX_AGE) {
                torrent.destroy();
                this.torrentCache.delete(infoHash);
                console.log('Cleaned up cached torrent:', infoHash);
            }
        }
    }

    async getTorrentInfo(magnetUri) {
        return new Promise((resolve, reject) => {
            try {
                const parsed = parseTorrent(magnetUri);
                const infoHash = parsed.infoHash;
                
                const existingTorrent = this.client.get(infoHash) || this.torrentCache.get(infoHash);
                
                if (existingTorrent && existingTorrent.ready) {
                    const info = this.buildTorrentInfo(existingTorrent, magnetUri);
                    resolve(info);
                    return;
                }

                const torrent = this.client.add(magnetUri);
                
                let timeout = setTimeout(() => {
                    if (!torrent.ready) {
                        torrent.destroy();
                        resolve(this.getBasicTorrentInfo(magnetUri));
                    }
                }, 15000);

                torrent.on('ready', () => {
                    clearTimeout(timeout);
                    const info = this.buildTorrentInfo(torrent, magnetUri);
                    this.torrentCache.set(infoHash, torrent);
                    resolve(info);
                });

                torrent.on('error', (err) => {
                    clearTimeout(timeout);
                    console.log('Torrent error, returning basic info');
                    resolve(this.getBasicTorrentInfo(magnetUri));
                });
            } catch (error) {
                resolve(this.getBasicTorrentInfo(magnetUri));
            }
        });
    }

    buildTorrentInfo(torrent, magnetUri) {
        const videoFiles = torrent.files.filter(file => this.getFileType(file.name) === 'video');
        const isBundle = torrent.files.length > 1;
        
        return {
            name: torrent.name,
            infoHash: torrent.infoHash,
            files: torrent.files.map((file, index) => ({
                index: index,
                name: file.name,
                length: file.length,
                type: this.getFileType(file.name),
                isVideo: this.getFileType(file.name) === 'video'
            })),
            videoFiles: videoFiles.map((file, index) => ({
                index: index,
                originalIndex: torrent.files.indexOf(file),
                name: file.name,
                length: file.length,
                type: this.getFileType(file.name)
            })),
            totalLength: torrent.length,
            peers: torrent.numPeers,
            downloadSpeed: torrent.downloadSpeed,
            uploadSpeed: torrent.uploadSpeed,
            progress: torrent.progress,
            ready: true,
            isBundle: isBundle,
            totalFiles: torrent.files.length,
            videoFileCount: videoFiles.length
        };
    }

    getBasicTorrentInfo(magnetUri) {
        try {
            const parsed = parseTorrent(magnetUri);
            return {
                name: parsed.name || 'Unknown',
                infoHash: parsed.infoHash,
                files: [],
                videoFiles: [],
                totalLength: 0,
                peers: 0,
                downloadSpeed: 0,
                uploadSpeed: 0,
                progress: 0,
                ready: false,
                isBundle: false,
                totalFiles: 0,
                videoFileCount: 0
            };
        } catch (error) {
            return {
                name: 'Invalid magnet link',
                infoHash: null,
                files: [],
                videoFiles: [],
                totalLength: 0,
                peers: 0,
                downloadSpeed: 0,
                uploadSpeed: 0,
                progress: 0,
                ready: false,
                isBundle: false,
                totalFiles: 0,
                videoFileCount: 0
            };
        }
    }
}

module.exports = TorrentStreamer;