require('dotenv').config();
const { Client, GatewayIntentBits, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ChannelType, PermissionsBitField, SlashCommandBuilder, REST, Routes, ActivityType } = require('discord.js');
const mongoose = require('mongoose');
const axios = require('axios');
const crypto = require('crypto');

// ===== ENVIRONMENT CHECK (runs immediately on startup) =====
console.log('');
console.log('═══════════════════════════════════════');
console.log('  StrikeX Bot - Environment Check');
console.log('═══════════════════════════════════════');

const requiredVars = [
    { key: 'BOT_TOKEN', name: 'Discord Bot Token' },
    { key: 'CLIENT_ID', name: 'Bot Client ID' },
    { key: 'MONGO_URI', name: 'MongoDB URI' },
];

const optionalVars = [
    { key: 'GUILD_ID', name: 'Discord Server ID (optional - speeds up slash commands)' },
    { key: 'API_KEY', name: 'API Server Key (optional - default: strikexx)' },
    { key: 'ADMIN_KEY', name: 'Admin Key (optional - for HWID resets)' },
];

let allGood = true;

console.log('');
console.log('[REQUIRED]');
for (const v of requiredVars) {
    const val = process.env[v.key];
    if (!val || val === '') {
        console.log('  ❌ ' + v.name + ' (' + v.key + ') -- MISSING!');
        allGood = false;
    } else {
        const masked = val.length > 8 ? val.substring(0, 4) + '...' + val.substring(val.length - 4) : '***';
        console.log('  ✅ ' + v.name + ' (' + v.key + ') -- ' + masked);
    }
}

console.log('');
console.log('[OPTIONAL]');
for (const v of optionalVars) {
    const val = process.env[v.key];
    if (!val || val === '') {
        console.log('  ⚠️  ' + v.name);
    } else {
        console.log('  ✅ ' + v.name + ' -- set');
    }
}

console.log('');
console.log('═══════════════════════════════════════');
console.log('');

if (!allGood) {
    console.error('❌ MISSING REQUIRED ENVIRONMENT VARIABLES! Fix your .env file and restart.');
    process.exit(1);
}

const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent, GatewayIntentBits.GuildMembers] });

mongoose.connect(process.env.MONGO_URI)
    .then(() => console.log('✅ Connected to MongoDB'))
    .catch(err => console.error('❌ MongoDB Error:', err.message));

// ===== MODELS =====
const User = mongoose.model('User', new mongoose.Schema({ discordId: String, key: String, expiry: Date, hwid: String }));
const UsedTX = mongoose.model('UsedTX', new mongoose.Schema({ txid: String, date: Date }));

// ===== CONSTANTS =====
const WEBHOOK_URL = "https://discord.com/api/webhooks/1525785618842386603/YDbl5L502MZzul9IZv5FzuSdimQ_-TEFPUx6fOZ2R139jTzmImlBR3vceXXEckwPRehc";
const PAYMENTS_CHANNEL_ID = "1525785598487564288";
const OWNER_ID = "1489469164371312761";
const UNVERIFIED_ROLE = "1526175241938796695";
const VERIFIED_ROLE = "1526175453956800642";
const GUILD_ID = process.env.GUILD_ID || null;

// ===== DURATION PARSER =====
// Accepts formats like: 30d (30 days), 1h (1 hour), 7d (7 days), 48h (48 hours)
function parseDuration(str) {
    if (!str || str === '') return null;

    str = str.toLowerCase().trim();

    // Check for day format: NUMBERd (e.g. "30d", "7d", "1d")
    const dayMatch = str.match(/^(\d+)d$/);
    if (dayMatch) {
        const days = parseInt(dayMatch[1]);
        if (days < 1) return null;
        return days * 24 * 60 * 60 * 1000; // Convert days to ms
    }

    // Check for hour format: NUMBERh (e.g. "1h", "48h", "12h")
    const hourMatch = str.match(/^(\d+)h$/);
    if (hourMatch) {
        const hours = parseInt(hourMatch[1]);
        if (hours < 1) return null;
        return hours * 60 * 60 * 1000; // Convert hours to ms
    }

    // Also support plain number (assume days for backward compatibility)
    const numMatch = str.match(/^(\d+)$/);
    if (numMatch) {
        const days = parseInt(numMatch[1]);
        if (days < 1) return null;
        return days * 24 * 60 * 60 * 1000;
    }

    return null; // Invalid format
}

function formatDuration(ms) {
    const totalHours = ms / (1000 * 60 * 60);
    if (totalHours < 24) {
        return totalHours + ' hour' + (totalHours !== 1 ? 's' : '');
    } else {
        const days = totalHours / 24;
        return days + ' day' + (days !== 1 ? 's' : '');
    }
}

// ===== SLASH COMMAND REGISTRATION =====
async function registerCommands() {
    const commands = [
        new SlashCommandBuilder()
            .setName('generatekey')
            .setDescription('Generate a license key (Owner only)')
            .addStringOption(option =>
                option.setName('duration')
                    .setDescription('Duration - use 30d (days) or 1h (hours). Example: 7d, 48h, 30d')
                    .setRequired(true))
            .addStringOption(option =>
                option.setName('type')
                    .setDescription('Product type')
                    .setRequired(false)
                    .addChoices(
                        { name: 'Cheat', value: 'cheat' },
                        { name: 'Spoofer', value: 'spoofer' },
                        { name: 'Both', value: 'both' }
                    )),

        new SlashCommandBuilder()
            .setName('keyinfo')
            .setDescription('Check info about a license key (Owner only)')
            .addStringOption(option =>
                option.setName('key')
                    .setDescription('The license key to check')
                    .setRequired(true)),
    ];

    const rest = new REST({ version: '10' }).setToken(process.env.BOT_TOKEN);

    try {
        console.log('🔄 Registering slash commands...');

        if (GUILD_ID) {
            await rest.put(Routes.applicationGuildCommands(process.env.CLIENT_ID, GUILD_ID), { body: commands });
            console.log('✅ Slash commands registered for guild!');
        } else {
            await rest.put(Routes.applicationCommands(process.env.CLIENT_ID), { body: commands });
            console.log('✅ Global slash commands registered! (may take an hour to appear)');
        }
    } catch (error) {
        console.error('❌ Failed to register commands:', error.message);
    }
}

// ===== UPDATE RICH PRESENCE =====
async function updatePresence() {
    if (!client.user) return;

    try {
        const guild = client.guilds.cache.first();
        const memberCount = guild ? guild.memberCount : 0;
        const serverCount = client.guilds.cache.size;

        client.user.setPresence({
            activities: [{
                name: 'StrikeX | ' + serverCount + ' server' + (serverCount !== 1 ? 's' : ''),
                type: ActivityType.Playing
            }],
            status: 'online'
        });

        console.log('🎮 Rich Presence -- ' + serverCount + ' server(s), ' + memberCount + ' members');
    } catch (err) {
        // Non-critical
    }
}

client.on('ready', async () => {
    console.log('✅ StrikeX Bot Running 24/7');
    console.log('🤖 Logged in as ' + client.user.tag);

    await updatePresence();
    setInterval(updatePresence, 30 * 60 * 1000);
    await registerCommands();
});

// Give Unverified role on join
client.on('guildMemberAdd', async member => {
    const unverifiedRole = member.guild.roles.cache.get(UNVERIFIED_ROLE);
    if (unverifiedRole) await member.roles.add(unverifiedRole).catch(() => {});
});

// ===== SLASH COMMAND HANDLER =====
client.on('interactionCreate', async interaction => {
    if (!interaction.isCommand()) return;

    const { commandName } = interaction;

    if (commandName === 'generatekey') {
        if (interaction.user.id !== OWNER_ID) {
            return interaction.reply({
                content: '❌ Only the owner can use this command.',
                ephemeral: true
            });
        }

        await interaction.deferReply({ ephemeral: true });

        const durationStr = interaction.options.getString('duration');
        const productType = interaction.options.getString('type') || 'cheat';

        // Parse duration
        const durationMs = parseDuration(durationStr);
        if (!durationMs) {
            return interaction.editReply({
                content: '❌ Invalid duration format. Use `30d` for 30 days or `1h` for 1 hour. Examples: `7d`, `48h`, `30d`'
            });
        }

        const key = crypto.randomBytes(8).toString('hex').toUpperCase();
        const expiry = new Date(Date.now() + durationMs);

        try {
            await new User({
                discordId: interaction.user.id,
                key,
                expiry,
                hwid: ''
            }).save();

            const embed = new EmbedBuilder()
                .setTitle('🔑 Key Generated')
                .setColor(0x00ff88)
                .addFields(
                    { name: 'Key', value: '`' + key + '`', inline: false },
                    { name: 'Duration', value: formatDuration(durationMs), inline: true },
                    { name: 'Expires', value: expiry.toLocaleDateString() + ' ' + expiry.toLocaleTimeString(), inline: true },
                    { name: 'Product', value: productType, inline: true }
                )
                .setTimestamp();

            await interaction.editReply({ embeds: [embed] });

            const pChannel = await client.channels.fetch(PAYMENTS_CHANNEL_ID).catch(() => null);
            if (pChannel) {
                pChannel.send({
                    embeds: [new EmbedBuilder()
                        .setTitle('🔑 Key Generated (Manual)')
                        .setColor(0x00aaff)
                        .addFields(
                            { name: 'Generated by', value: '<@' + interaction.user.id + '>', inline: true },
                            { name: 'Duration', value: formatDuration(durationMs), inline: true },
                            { name: 'Key', value: '`' + key + '`', inline: false }
                        )
                        .setTimestamp()
                    ]
                });
            }
        } catch (err) {
            console.error('Key generation error:', err);
            await interaction.editReply({ content: '❌ Failed to generate key: ' + err.message });
        }
    }

    if (commandName === 'keyinfo') {
        if (interaction.user.id !== OWNER_ID) {
            return interaction.reply({
                content: '❌ Only the owner can use this command.',
                ephemeral: true
            });
        }

        await interaction.deferReply({ ephemeral: true });

        const queryKey = interaction.options.getString('key').toUpperCase();
        const keyData = await User.findOne({ key: queryKey });

        if (!keyData) {
            return interaction.editReply({ content: '❌ Key `' + queryKey + '` not found in database.' });
        }

        const embed = new EmbedBuilder()
            .setTitle('🔑 Key Information')
            .setColor(0x00aaff)
            .addFields(
                { name: 'Key', value: '`' + keyData.key + '`', inline: false },
                { name: 'Discord', value: keyData.discordId ? '<@' + keyData.discordId + '>' : 'N/A', inline: true },
                { name: 'Expires', value: keyData.expiry ? keyData.expiry.toLocaleDateString() + ' ' + keyData.expiry.toLocaleTimeString() : 'Never', inline: true },
                { name: 'HWID', value: keyData.hwid ? '`' + keyData.hwid + '`' : 'Not bound', inline: true },
                { name: 'Expired?', value: (keyData.expiry && new Date(keyData.expiry) < new Date()) ? '❌ Expired' : '✅ Active', inline: true }
            )
            .setTimestamp();

        await interaction.editReply({ embeds: [embed] });
    }
});

// ===== BUTTON / SELECT MENU HANDLER =====
client.on('interactionCreate', async interaction => {
    if (!interaction.isButton() && !interaction.isStringSelectMenu()) return;

    if (interaction.isButton() && interaction.customId === 'accept_rules') {
        const member = interaction.member;
        const unverifiedRole = member.guild.roles.cache.get(UNVERIFIED_ROLE);
        const verifiedRole = member.guild.roles.cache.get(VERIFIED_ROLE);

        if (unverifiedRole) await member.roles.remove(unverifiedRole);
        if (verifiedRole) await member.roles.add(verifiedRole);

        await interaction.reply({ content: '✅ You are now **Verified**! Welcome to StrikeX.', ephemeral: true });
        return;
    }

    if (interaction.isButton() && interaction.customId === 'create_ticket') {
        const ticket = await interaction.guild.channels.create({
            name: 'purchase-' + interaction.user.username,
            type: ChannelType.GuildText,
            permissionOverwrites: [
                { id: interaction.guild.id, deny: [PermissionsBitField.Flags.ViewChannel] },
                { id: interaction.user.id, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages] }
            ]
        });

        interaction.reply({ content: '✅ Ticket created -> ' + ticket, ephemeral: true });

        const menu = new StringSelectMenuBuilder()
            .setCustomId('product_select')
            .setPlaceholder('Select your product...')
            .addOptions([
                { label: '24h Cheat', value: 'cheat_24h_5', emoji: '⚡' },
                { label: '7d Cheat', value: 'cheat_7d_20', emoji: '⚡' },
                { label: '30d Cheat', value: 'cheat_30d_45', emoji: '⚡' },
                { label: 'Lifetime Cheat', value: 'cheat_life_130', emoji: '⚡' },
                { label: 'Permanent Spoofer', value: 'spoof_perm_35', emoji: '' },
                { label: 'Temporary Spoofer', value: 'spoof_temp_15', emoji: '' }
            ]);

        ticket.send({ 
            embeds: [new EmbedBuilder().setTitle('🛒 Choose Product').setColor(0x00ff88)], 
            components: [new ActionRowBuilder().addComponents(menu)] 
        });
        return;
    }

    if (interaction.isStringSelectMenu() && interaction.customId === 'product_select') {
        const [_, plan, price] = interaction.values[0].split('_');
        interaction.reply({
            embeds: [new EmbedBuilder()
                .setTitle('💎 Payment Instructions')
                .setDescription('**Product:** ' + interaction.values[0].replace(/_/g, ' ') + '\\n**Price:** $' + price + '\\n\\nSend exact amount then paste **TXID** here.')
                .setColor(0x00ff88)
                .addFields(
                    { name: 'Bitcoin', value: '`bc1qknrm6zgfwkxl3dp5rgze6ha335ml69tzed7ph4`', inline: false },
                    { name: 'Litecoin', value: '`LdX2Svxt2MdhfZNyjV1Tm4Pj41yuzmAFka`', inline: false },
                    { name: 'ETH / BNB', value: '`0x7382956c59E425df370Ca365286538236d06e3A0`', inline: false },
                    { name: 'Solana', value: '`DzxPUtXm9fwXDZ4T7r5e7HsRh34XsJoHVGuRexCE4f2Q`', inline: false }
                )
            ]
        });
        return;
    }
});

// ===== PREFIX COMMANDS =====
client.on('messageCreate', async message => {
    if (message.content.startsWith('!reset')) {
        if (message.author.id !== OWNER_ID) {
            return message.reply('❌ Only the owner can use this command.');
        }

        const args = message.content.split(' ');
        if (args.length < 2) {
            return message.reply('Usage: `!reset <KEY>` - Resets HWID for a key so the user can activate on a new device.');
        }

        const keyToReset = args[1].toUpperCase();
        const user = await User.findOne({ key: keyToReset });

        if (!user) {
            return message.reply('❌ Key `' + keyToReset + '` not found in database.');
        }

        if (!user.hwid || user.hwid === '') {
            return message.reply('❌ Key `' + keyToReset + '` has no HWID bound (not activated yet).');
        }

        const oldHwid = user.hwid;
        user.hwid = '';
        await user.save();

        message.channel.send({
            embeds: [new EmbedBuilder()
                .setTitle('🔄 HWID Reset Successful')
                .setColor(0x00ff88)
                .addFields(
                    { name: 'Key', value: '`' + keyToReset + '`', inline: false },
                    { name: 'Old HWID', value: '`' + oldHwid + '`', inline: false },
                    { name: 'Status', value: '✅ User can now activate on a new device', inline: false }
                )
                .setTimestamp()
            ]
        });

        const pChannel = await client.channels.fetch(PAYMENTS_CHANNEL_ID).catch(() => null);
        if (pChannel) {
            pChannel.send({
                embeds: [new EmbedBuilder()
                    .setTitle('🔄 HWID Reset')
                    .setColor(0xffaa00)
                    .addFields(
                        { name: 'Key', value: '`' + keyToReset + '`', inline: true },
                        { name: 'Old HWID', value: '`' + oldHwid + '`', inline: true },
                        { name: 'Reset by', value: '<@' + message.author.id + '>', inline: true }
                    )
                    .setTimestamp()
                ]
            });
        }
    }

    if (message.content === '!rules') {
        const embed = new EmbedBuilder()
            .setTitle('📜 Server Rules & Guidelines')
            .setDescription('**Welcome to StrikeX!** Please read the rules below.')
            .setColor(0x00ff88)
            .addFields(
                { name: 'General Rules', value: '• Be respectful to everyone\\n• No spam, flooding, or excessive caps\\n• No toxicity, drama, or harassment\\n• No advertising without permission\\n• No sharing cracks or free cheats' },
                { name: 'Payment Rules', value: '• All purchases must go through the store panel\\n• No chargebacks or scams\\n• No refunds after payment\\n• Do not ask for free keys' },
                { name: 'Support Rules', value: '• Use tickets for support only\\n• Do not ping staff unnecessarily\\n• Be patient' },
                { name: 'Prohibited', value: '• Sharing keys\\n• Reselling keys\\n• Promoting other cheats\\n• Asking for HWID resets without purchase' }
            )
            .setFooter({ text: 'By clicking I Agree, you accept the rules.' });

        const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId('accept_rules')
                .setLabel('I Agree')
                .setStyle(ButtonStyle.Success)
                .setEmoji('✅')
        );

        message.channel.send({ embeds: [embed], components: [row] });
    }

    if (message.content === '!panel' && message.author.id === OWNER_ID) {
        const embed = new EmbedBuilder()
            .setTitle('⚡ StrikeX Store ⚡')
            .setDescription('**Premium Fortnite Cheats & HWID Spoofers**\\nUndetected • Daily Updates • Instant Delivery')
            .setColor(0x00ff88)
            .addFields(
                { name: '🔥 Fortnite Cheat', value: '```24 Hours -- $5\\n7 Days -- $20\\n30 Days -- $45\\nLifetime -- $130```', inline: false },
                { name: '🛡️ HWID Spoofer', value: '```Permanent -- $35\\nTemporary -- $15```', inline: false },
                { name: '✅ How It Works', value: '1. Click Purchase\\n2. Select Product\\n3. Pay Crypto\\n4. Paste TXID -> Auto Verified' }
            )
            .setFooter({ text: 'StrikeX' });

        const button = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId('create_ticket')
                .setLabel('🛒 Purchase Now')
                .setStyle(ButtonStyle.Success)
                .setEmoji('🛒')
        );

        message.channel.send({ embeds: [embed], components: [button] });
    }

    if (message.content === '!close' && message.channel.name.startsWith('purchase-')) {
        message.reply(' Closing ticket in 5 seconds...');
        setTimeout(() => message.channel.delete().catch(() => {}), 5000);
    }
});

// ===== AUTO RESPONSES IN TICKETS =====
client.on('messageCreate', async message => {
    if (message.channel.name.startsWith('purchase-') && !message.author.bot) {
        const content = message.content.toLowerCase().trim();
        const txid = message.content.trim();

        if (content === 'hi' || content === 'hello' || content === 'hey') {
            message.reply("Hello! Please send your TXID after payment.");
        } 
        else if (content.includes('how do i get my txid') || content.includes('where is txid')) {
            message.reply("After payment, copy the **Transaction ID (TXID)** from your wallet history.");
        } 
        else if (content.includes('how long') || content.includes('when')) {
            message.reply("Usually verified within 1-5 minutes.");
        } 
        else if (content.includes('is this a rat') || content.includes('rat')) {
            message.reply("No, this is not a rat. It's a legitimate paid cheat service.");
        } 
        else if (content.includes('who is owner') || content.includes('who owns')) {
            message.reply("The owner is <@" + OWNER_ID + ">.");
        } 
        else if (content.includes('thanks')) {
            message.reply("You're welcome! Enjoy your purchase 🔥");
        } 
        else if (txid.length > 30) {
            const success = await verifyPayment(txid, message);
            if (!success) {
                message.reply('❌ **Invalid or fake TXID!**\\nHey did you try sending a fake TXID 😡');
            }
        }
    }
});

// ===== PAYMENT VERIFICATION =====
async function verifyPayment(txid, message) {
    if (await UsedTX.findOne({ txid })) return false;

    let verified = false;
    let network = "Unknown";

    if (txid.length > 70) {
        try {
            const res = await axios.post('https://api.mainnet-beta.solana.com', { jsonrpc: "2.0", id: 1, method: "getTransaction", params: [txid, { commitment: "confirmed" }] });
            if (res.data.result) { verified = true; network = "Solana"; }
        } catch(e) {}
    } else if (txid.length >= 60 && txid.length <= 70) {
        try {
            const res = await axios.get('https://blockchain.info/rawtx/' + txid);
            if (res.data) { verified = true; network = "Bitcoin"; }
        } catch(e) {}
    } else if (txid.startsWith('L') || txid.length >= 60) {
        try {
            const res = await axios.get('https://api.blockcypher.com/v1/ltc/main/txs/' + txid);
            if (res.data) { verified = true; network = "Litecoin"; }
        } catch(e) {}
    } else if (txid.length === 66 && txid.startsWith('0x')) {
        try {
            const res = await axios.post('https://eth.llamarpc.com', { jsonrpc: "2.0", id: 1, method: "eth_getTransactionByHash", params: [txid] });
            if (res.data.result) { verified = true; network = "ETH/BNB"; }
        } catch(e) {}
    }

    if (verified) {
        const user = message.author;
        await new UsedTX({ txid }).save();

        const member = await message.guild.members.fetch(user.id).catch(() => null);
        if (member) await member.roles.add('1525768447965790278');

        const key = crypto.randomBytes(8).toString('hex').toUpperCase();
        await new User({ discordId: user.id, key, expiry: new Date(Date.now() + 999 * 86400000) }).save();

        await sendPaymentLog(user, message.channel.name, txid, key, network);

        message.channel.send('✅ **Payment Verified!**\\n**Network:** ' + network + '\\n**Key:** `' + key + '`\\n\\nTicket closing in 8 seconds...');

        user.send('✅ **Payment Successful!**\\n**Key:** `' + key + '`').catch(() => {});

        setTimeout(() => message.channel.delete().catch(() => {}), 8000);
    }
    return verified;
}

async function sendPaymentLog(user, product, txid, key, network) {
    const paymentsChannel = await client.channels.fetch(PAYMENTS_CHANNEL_ID).catch(() => null);
    if (paymentsChannel) {
        paymentsChannel.send({
            content: '<@' + OWNER_ID + '> New Payment!',
            embeds: [new EmbedBuilder()
                .setTitle('💰 New Payment Received!')
                .setColor(0x00ff88)
                .addFields(
                    { name: 'User', value: '<@' + user.id + '>', inline: true },
                    { name: 'Product', value: product, inline: true },
                    { name: 'Network', value: network, inline: true },
                    { name: 'TXID', value: '`' + txid + '`', inline: false },
                    { name: 'Key', value: '`' + key + '`', inline: false }
                )
                .setTimestamp()
            ]
        });
    }
}

client.login(process.env.BOT_TOKEN);
