const { spawn, exec } = require('child_process');
const fs = require('fs');
const path = require('path');

class MediaServerIntegration {
    constructor() {
        this.servers = {
            plex: { installed: false, running: false, port: 32400, name: 'Plex' },
            jellyfin: { installed: false, running: false, port: 8096, name: 'Jellyfin' },
            emby: { installed: false, running: false, port: 8096, name: 'Emby' }
        };
        this.tempLibrary = './temp_library';
        
        if (!fs.existsSync(this.tempLibrary)) {
            fs.mkdirSync(this.tempLibrary, { recursive: true });
        }
        
        this.detectMediaServers();
    }

    async detectMediaServers() {
        console.log('🔍 Detecting Media Servers...');
        
        // Check each server
        await this.checkServerStatus('plex', 'Plex Media Server', 32400);
        await this.checkServerStatus('jellyfin', 'jellyfin', 8096);
        await this.checkServerStatus('emby', 'EmbyServer', 8096);
        
        console.log('📊 Media Server Status:');
        console.log(`   Plex: ${this.servers.plex.running ? '✅ Running' : '❌ Not available'}`);
        console.log(`   Jellyfin: ${this.servers.jellyfin.running ? '✅ Running' : '❌ Not available'}`);
        console.log(`   Emby: ${this.servers.emby.running ? '✅ Running' : '❌ Not available'}`);
    }

    async checkServerStatus(serverName, processName, port) {
        try {
            // Check if port is open
            const isPortOpen = await this.checkPort(port);
            // Check if process is running
            const isProcessRunning = await this.checkProcess(processName);
            
            this.servers[serverName].installed = isProcessRunning || isPortOpen;
            this.servers[serverName].running = isPortOpen;
            
            if (this.servers[serverName].running) {
                console.log(`   ✅ ${serverName} detected on port ${port}`);
            }
        } catch (error) {
            console.log(`   ❌ ${serverName} check failed: ${error.message}`);
        }
    }

    checkProcess(processName) {
        return new Promise((resolve) => {
            const command = process.platform === 'win32' 
                ? `tasklist | findstr /i ${processName}`
                : `ps aux | grep ${processName} | grep -v grep`;

            exec(command, (error, stdout) => {
                resolve(!error && stdout && stdout.includes(processName));
            });
        });
    }

    checkPort(port) {
        return new Promise((resolve) => {
            const net = require('net');
            const socket = new net.Socket();
            
            socket.setTimeout(2000);
            socket.on('connect', () => {
                socket.destroy();
                resolve(true);
            });
            socket.on('timeout', () => {
                socket.destroy();
                resolve(false);
            });
            socket.on('error', () => {
                resolve(false);
            });
            
            socket.connect(port, 'localhost');
        });
    }

    async streamWithMediaServer(torrentFile, fileName, options = {}) {
        console.log(`📡 Setting up media server stream for: ${fileName}`);
        
        // Create temporary file for media server
        const tempFilePath = await this.createTempFile(torrentFile, fileName);
        
        // Determine which server to use
        const server = await this.selectMediaServer(options.preferredServer);
        
        if (!server) {
            throw new Error('No media server available for streaming');
        }

        console.log(`🎯 Using ${server} for media server streaming`);
        
        return this.getStreamUrl(server, tempFilePath, fileName);
    }

    async createTempFile(torrentFile, fileName) {
        return new Promise((resolve, reject) => {
            const tempPath = path.join(this.tempLibrary, `media_${Date.now()}_${fileName}`);
            const writeStream = fs.createWriteStream(tempPath);
            
            console.log(`📁 Creating media server temp file: ${tempPath}`);
            
            torrentFile.createReadStream().pipe(writeStream);
            
            writeStream.on('finish', () => {
                console.log(`✅ Temp file created: ${tempPath}`);
                resolve(tempPath);
            });
            
            writeStream.on('error', reject);
        });
    }

    async selectMediaServer(preferred = 'auto') {
        if (preferred !== 'auto' && this.servers[preferred].running) {
            return preferred;
        }

        // Auto-select: prefer Plex > Jellyfin > Emby
        if (this.servers.plex.running) return 'plex';
        if (this.servers.jellyfin.running) return 'jellyfin';
        if (this.servers.emby.running) return 'emby';
        
        return null;
    }

    getStreamUrl(server, filePath, fileName) {
        const baseUrls = {
            plex: `http://localhost:32400`,
            jellyfin: `http://localhost:8096`,
            emby: `http://localhost:8096`
        };

        const streamId = this.generateStreamId();
        
        // For research purposes, we'll create a note about media server capabilities
        // In a real implementation, you'd integrate with the media server API
        return {
            server: server,
            name: this.servers[server].name,
            streamUrl: `/api/smart-stream/${streamId}`, // Fallback to our stream
            directUrl: `${baseUrls[server]}/web/index.html`, // Link to web interface
            filePath: filePath,
            fileName: fileName,
            supports: {
                embeddedSubtitles: true,
                multipleAudioTracks: true,
                transcoding: true,
                chapterSupport: true,
                formatConversion: true
            },
            note: `Media server streaming via ${this.servers[server].name}. Use web interface for full features.`
        };
    }

    generateStreamId() {
        return 'media_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5);
    }

    // Clean up temp files
    cleanupTempFiles() {
        try {
            const files = fs.readdirSync(this.tempLibrary);
            const now = Date.now();
            const MAX_AGE = 60 * 60 * 1000; // 1 hour
            
            files.forEach(file => {
                const filePath = path.join(this.tempLibrary, file);
                const stats = fs.statSync(filePath);
                
                if (now - stats.mtime.getTime() > MAX_AGE) {
                    fs.unlinkSync(filePath);
                    console.log(`🧹 Cleaned up media temp file: ${file}`);
                }
            });
        } catch (error) {
            console.error('Error cleaning media temp files:', error);
        }
    }
}

module.exports = MediaServerIntegration;