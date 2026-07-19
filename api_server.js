require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const crypto = require('crypto');

const app = express();
app.use(express.json());

const PORT = process.env.API_PORT || 3001;
const API_KEY = process.env.API_KEY || 'strikex_secret_key_change_me';

// Connect to MongoDB (same DB as bot)
mongoose.connect(process.env.MONGO_URI)
    .then(() => console.log('✅ API Server connected to MongoDB'))
    .catch(err => console.error('❌ MongoDB Error:', err.message));

// User model (same as bot)
const User = mongoose.model('ApiUser', new mongoose.Schema({
    discordId: String,
    key: String,
    expiry: Date,
    hwid: String
}), 'users');

// Simple auth middleware
function authMiddleware(req, res, next) {
    const apiKey = req.headers['x-api-key'];
    if (apiKey !== API_KEY) {
        return res.status(401).json({ valid: false, error: 'Unauthorized' });
    }
    next();
}

// Validate key + HWID (called by the cheat on startup)
app.post('/api/validate', authMiddleware, async (req, res) => {
    try {
        const { key, hwid } = req.body;

        if (!key || !hwid) {
            return res.json({ 
                valid: false, 
                message: 'Missing key or HWID' 
            });
        }

        // Find the key in database
        const user = await User.findOne({ key: key.toUpperCase() });

        if (!user) {
            return res.json({ 
                valid: false, 
                message: 'Invalid key' 
            });
        }

        // Check expiry
        if (user.expiry && new Date(user.expiry) < new Date()) {
            return res.json({ 
                valid: false, 
                message: 'Key expired' 
            });
        }

        // Check HWID
        if (!user.hwid || user.hwid === '') {
            // First activation - bind HWID
            user.hwid = hwid;
            await user.save();
            return res.json({ 
                valid: true, 
                message: 'Key activated! HWID bound.',
                expires: user.expiry 
            });
        }

        // HWID mismatch - 1 device only
        if (user.hwid !== hwid) {
            return res.json({ 
                valid: false, 
                message: 'Key already in use on another device. Visit Discord for HWID reset.' 
            });
        }

        // All checks passed
        return res.json({ 
            valid: true, 
            message: 'Key validated successfully',
            expires: user.expiry 
        });
    } catch (err) {
        console.error('Validate error:', err);
        res.status(500).json({ valid: false, message: 'Server error' });
    }
});

// Check key status (without validating again)
app.post('/api/status', authMiddleware, async (req, res) => {
    try {
        const { key } = req.body;
        if (!key) return res.json({ valid: false, message: 'Missing key' });

        const user = await User.findOne({ key: key.toUpperCase() });
        if (!user) return res.json({ valid: false, message: 'Key not found' });

        if (user.expiry && new Date(user.expiry) < new Date()) {
            return res.json({ valid: false, message: 'Expired', expires: user.expiry });
        }

        return res.json({ 
            valid: true, 
            hwid_bound: !!user.hwid && user.hwid !== '',
            expires: user.expiry 
        });
    } catch (err) {
        res.status(500).json({ valid: false, message: 'Server error' });
    }
});

// HWID reset endpoint (called by Discord bot via !reset or authenticated)
app.post('/api/reset', authMiddleware, async (req, res) => {
    try {
        const { key, adminKey } = req.body;

        if (!key) return res.json({ success: false, message: 'Missing key' });

        // Admin verification
        if (adminKey !== process.env.ADMIN_KEY) {
            return res.json({ success: false, message: 'Unauthorized' });
        }

        const user = await User.findOne({ key: key.toUpperCase() });
        if (!user) return res.json({ success: false, message: 'Key not found' });

        // Clear HWID
        user.hwid = '';
        await user.save();

        return res.json({ 
            success: true, 
            message: 'HWID reset successfully. User can now activate on a new device.' 
        });
    } catch (err) {
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// Health check
app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

app.listen(PORT, '0.0.0.0', () => {
    console.log(`✅ StrikeX Auth API running on port ${PORT}`);
});
