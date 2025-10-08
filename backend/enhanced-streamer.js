const WebTorrent = require('webtorrent');
const MediaServerIntegration = require('./media-server-integration');
const fs = require('fs');
const path = require('path');

class EnhancedStreamer {
    constructor() {
        this.client = new WebTorrent();
        this.mediaServer = new MediaServerIntegration();
        this.streams = new Map();
        this.mediaStreams = new Map();
        this.tempDir = './temp_streams';
        
        // Create temp directory
        if (!fs.existsSync(this.tempDir)) {
            fs.mkdirSync(this.tempDir, { recursive: true });
        }
        
        // Clean up temp files every hour
        setInterval(() => {
            this.cleanupTempFiles();
        }, 60 * 60 * 1000);
    }

    async createSmartStream(magnetUri, fileIndex = 0) {
        console.log(`🎯 Starting Smart Stream Analysis...`);
        
        const torrent = await this.addTorrent(magnetUri);
        const file = this.selectVideoFile(torrent.files, fileIndex);
        
        if (!file) {
            throw new Error('No video file found');
        }

        const fileName = file.name.toLowerCase();
        const isMkv = fileName.endsWith('.mkv');
        const hasComplexAudio = this.hasMultipleAudioTracks(file.name);
        const fileSize = file.length;

        console.log(`🎯 Smart Stream Analysis:`);
        console.log(`   File: ${file.name}`);
        console.log(`   Type: ${isMkv ? 'MKV (Complex)' : 'Simple'}`);
        console.log(`   Size: ${this.formatBytes(fileSize)}`);
        console.log(`   Audio Tracks: ${hasComplexAudio ? 'Multiple' : 'Single'}`);

        // For MKV files, try media server first, then fallback to direct streaming
        if (isMkv) {
            console.log(`   🎯 MKV detected - attempting media server streaming...`);
            try {
                return await this.createMediaServerStream(torrent, file);
            } catch (error) {
                console.log(`   ⚠️ Media server failed, falling back to direct streaming: ${error.message}`);
                return await this.createDirectStream(torrent, file, 'webtorrent_mkv');
            }
        } else {
            // For non-MKV files, use direct streaming
            console.log(`   🎯 Non-MKV file - using direct streaming`);
            return await this.createDirectStream(torrent, file, 'webtorrent');
        }
    }

    async createMediaServerStream(torrent, file) {
        try {
            console.log(`   📡 Attempting media server streaming...`);
            
            // First, create a temporary file for the media server
            const tempFilePath = await this.createTempFile(file, file.name);
            console.log(`   ✅ Created temp file: ${tempFilePath}`);
            
            // Try to stream with media server
            const mediaStream = await this.mediaServer.streamWithMediaServer(file, file.name);
            const streamId = this.generateStreamId();
            
            this.mediaStreams.set(streamId, {
                type: 'media_server',
                mediaInfo: mediaStream,
                torrent: torrent,
                file: file,
                tempFilePath: tempFilePath,
                createdAt: Date.now(),
                supports: {
                    embeddedSubtitles: true,
                    multipleAudioTracks: true,
                    transcoding: true,
                    chapters: true
                }
            });

            console.log(`   ✅ Media server stream created: ${streamId}`);
            
            return {
                success: true,
                streamId: streamId,
                streamUrl: `/api/smart-stream/${streamId}`,
                method: 'media_server',
                server: mediaStream.server,
                supports: mediaStream.supports,
                info: {
                    fileName: file.name,
                    fileType: 'mkv',
                    embeddedSubtitles: true,
                    multipleAudio: true,
                    note: 'Full MKV support with embedded subtitles'
                }
            };

        } catch (error) {
            console.error(`   ❌ Media server stream failed: ${error.message}`);
            throw new Error(`Media server unavailable: ${error.message}`);
        }
    }

    async createDirectStream(torrent, file, method = 'webtorrent') {
        const streamId = this.generateStreamId();
        
        this.streams.set(streamId, {
            type: 'direct',
            torrent: torrent,
            file: file,
            method: method,
            createdAt: Date.now(),
            supports: {
                embeddedSubtitles: method === 'webtorrent_mkv',
                multipleAudioTracks: method === 'webtorrent_mkv',
                transcoding: false,
                chapters: false
            }
        });

        console.log(`   ✅ Direct stream created (${method}): ${streamId}`);
        
        return {
            success: true,
            streamId: streamId,
            streamUrl: `/api/smart-stream/${streamId}`,
            method: method,
            supports: {
                embeddedSubtitles: method === 'webtorrent_mkv',
                multipleAudioTracks: method === 'webtorrent_mkv',
                transcoding: false
            },
            info: {
                fileName: file.name,
                fileType: file.name.split('.').pop(),
                note: method === 'webtorrent_mkv' ? 'Direct MKV streaming' : 'Simple streaming'
            }
        };
    }

    // Create temporary file for media server
    async createTempFile(torrentFile, fileName) {
        return new Promise((resolve, reject) => {
            const tempPath = path.join(this.tempDir, `stream_${Date.now()}_${fileName}`);
            const writeStream = fs.createWriteStream(tempPath);
            
            console.log(`   📁 Creating temp file: ${tempPath}`);
            
            torrentFile.createReadStream().pipe(writeStream);
            
            writeStream.on('finish', () => {
                console.log(`   ✅ Temp file created: ${tempPath}`);
                resolve(tempPath);
            });
            
            writeStream.on('error', (error) => {
                console.error(`   ❌ Temp file creation failed: ${error.message}`);
                reject(error);
            });
        });
    }

    hasMultipleAudioTracks(fileName) {
        const patterns = [
            /dual.audio/i,
            /multi.audio/i,
            /english.dub/i,
            /japanese.original/i,
            /\[eng\]/i,
            /\[jpn\]/i,
            /dual/i,
            /multi/i
        ];
        
        return patterns.some(pattern => pattern.test(fileName));
    }

    async addTorrent(magnetUri) {
        return new Promise((resolve, reject) => {
            console.log(`   📥 Adding torrent: ${magnetUri.substring(0, 100)}...`);
            
            const torrent = this.client.add(magnetUri, (torrent) => {
                console.log(`   ✅ Torrent ready: ${torrent.name}`);
                console.log(`   📊 Files: ${torrent.files.length}, Size: ${this.formatBytes(torrent.length)}`);
                resolve(torrent);
            });
            
            torrent.on('error', (error) => {
                console.error(`   ❌ Torrent error: ${error.message}`);
                reject(error);
            });
            
            torrent.on('download', (bytes) => {
                console.log(`   ⬇️ Downloaded: ${this.formatBytes(bytes)} (${(torrent.progress * 100).toFixed(1)}%)`);
            });
            
            // Timeout after 45 seconds
            setTimeout(() => {
                if (!torrent.ready) {
                    console.log(`   ⏰ Torrent load timeout`);
                    torrent.destroy();
                    reject(new Error('Torrent loading timeout (45s)'));
                }
            }, 45000);
        });
    }

    selectVideoFile(files, requestedIndex = 0) {
        const videoFiles = files.filter(file => 
            file.name.match(/\.(mp4|mkv|avi|mov|wmv|flv|webm)$/i)
        );
        
        console.log(`   📄 Found ${videoFiles.length} video files out of ${files.length} total files`);
        
        const selectedFile = videoFiles[requestedIndex] || files[requestedIndex];
        
        if (selectedFile) {
            console.log(`   🎬 Selected file: ${selectedFile.name}`);
        } else {
            console.log(`   ❌ No suitable video file found at index ${requestedIndex}`);
        }
        
        return selectedFile;
    }

    generateStreamId() {
        return 'smart_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5);
    }

    setupSmartRoutes(app) {
        // Smart streaming endpoint
        app.post('/api/smart-stream', async (req, res) => {
            try {
                const { magnet, fileIndex = 0 } = req.body;
                console.log(`🎯 Smart stream request received`);
                
                if (!magnet) {
                    return res.status(400).json({
                        success: false,
                        error: 'Magnet link required'
                    });
                }
                
                const result = await this.createSmartStream(magnet, fileIndex);
                res.json(result);
            } catch (error) {
                console.error('Smart stream error:', error);
                res.status(500).json({ 
                    success: false, 
                    error: error.message 
                });
            }
        });

        // Smart stream endpoint - FIXED: Proper streaming for all methods
        app.get('/api/smart-stream/:streamId', (req, res) => {
            const { streamId } = req.params;
            const stream = this.streams.get(streamId) || this.mediaStreams.get(streamId);
            
            if (!stream) {
                console.error(`❌ Stream not found: ${streamId}`);
                return res.status(404).send('Stream not found or expired');
            }

            console.log(`🎯 Serving smart stream: ${streamId} (${stream.type})`);

            if (stream.type === 'media_server') {
                this.serveMediaServerStream(stream, req, res);
            } else {
                this.serveDirectStream(stream, req, res);
            }
        });

        // Stream info endpoint
        app.get('/api/smart-stream/:streamId/info', (req, res) => {
            const { streamId } = req.params;
            const stream = this.streams.get(streamId) || this.mediaStreams.get(streamId);
            
            if (!stream) {
                return res.status(404).json({ error: 'Stream not found' });
            }

            const info = {
                streamId: streamId,
                type: stream.type,
                fileName: stream.file.name,
                method: stream.method || stream.type,
                supports: stream.supports || {},
                createdAt: stream.createdAt,
                progress: stream.torrent ? stream.torrent.progress : 1
            };

            if (stream.type === 'media_server') {
                info.mediaServer = stream.mediaInfo.server;
                info.capabilities = stream.mediaInfo.supports;
            }

            res.json({ success: true, info });
        });

        // Cleanup endpoint
        app.delete('/api/smart-stream/:streamId', (req, res) => {
            const { streamId } = req.params;
            this.cleanupStream(streamId);
            res.json({ success: true, message: 'Stream cleaned up' });
        });
    }

    serveDirectStream(stream, req, res) {
        const { file } = stream;
        const range = req.headers.range;

        if (!file) {
            return res.status(404).send('File not found');
        }

        const contentType = this.getContentType(file.name);
        res.setHeader('Content-Type', contentType);
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Access-Control-Allow-Origin', '*');

        if (!range) {
            res.setHeader('Content-Length', file.length);
            const readStream = file.createReadStream();
            
            readStream.on('error', (err) => {
                console.error('Direct stream error:', err.message);
                if (!res.headersSent) {
                    res.status(500).send('Stream error: ' + err.message);
                }
            });

            return readStream.pipe(res);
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
            console.error('Direct range stream error:', err.message);
            if (!res.headersSent) {
                res.status(500).send('Stream error: ' + err.message);
            }
        });

        return readStream.pipe(res);
    }

    serveMediaServerStream(stream, req, res) {
        const { mediaInfo, file } = stream;
        
        console.log(`   📡 Media server stream requested`);
        
        if (!mediaInfo || !mediaInfo.directUrl) {
            console.log(`   ⚠️ No direct URL available, falling back to direct streaming`);
            return this.serveDirectStream(stream, req, res);
        }

        // For media server streams, we have two options:
        // 1. Redirect to the media server's stream (if available)
        // 2. Fall back to direct streaming
        
        const prefersRedirect = req.query.redirect !== 'false';
        
        if (prefersRedirect && mediaInfo.directUrl) {
            console.log(`   🔀 Redirecting to media server: ${mediaInfo.directUrl}`);
            return res.redirect(mediaInfo.directUrl);
        } else {
            console.log(`   ⚡ Using direct streaming fallback`);
            return this.serveDirectStream(stream, req, res);
        }
    }

    cleanupStream(streamId) {
        const stream = this.streams.get(streamId) || this.mediaStreams.get(streamId);
        if (stream) {
            // Clean up temp files for media server streams
            if (stream.tempFilePath && fs.existsSync(stream.tempFilePath)) {
                try {
                    fs.unlinkSync(stream.tempFilePath);
                    console.log(`🧹 Cleaned up temp file: ${stream.tempFilePath}`);
                } catch (error) {
                    console.error('Error cleaning temp file:', error);
                }
            }
            
            if (this.streams.has(streamId)) {
                this.streams.delete(streamId);
            } else if (this.mediaStreams.has(streamId)) {
                this.mediaStreams.delete(streamId);
            }
            
            console.log(`🧹 Cleaned up stream: ${streamId}`);
        }
    }

    cleanupTempFiles() {
        try {
            const files = fs.readdirSync(this.tempDir);
            const now = Date.now();
            const MAX_AGE = 60 * 60 * 1000; // 1 hour
            
            files.forEach(file => {
                const filePath = path.join(this.tempDir, file);
                const stats = fs.statSync(filePath);
                
                if (now - stats.mtime.getTime() > MAX_AGE) {
                    fs.unlinkSync(filePath);
                    console.log(`🧹 Cleaned up old temp file: ${file}`);
                }
            });
        } catch (error) {
            console.error('Error cleaning temp files:', error);
        }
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

    formatBytes(bytes) {
        if (bytes === 0) return '0 Bytes';
        const k = 1024;
        const sizes = ['Bytes', 'KB', 'MB', 'GB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
    }
}

module.exports = EnhancedStreamer;