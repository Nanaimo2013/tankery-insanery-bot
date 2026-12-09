/*
 * Tankery Insanery - MTC Match Manager
 * Copyright © Nan's Studio's
 * All rights reserved.
 */
'use strict';

const path = require('node:path');
const { SlashCommandBuilder, AttachmentBuilder } = require('discord.js');
const { ValidationError } = require('../../utils/validators');

const GIF_FILE = path.join(__dirname, '../../../assets/bite.gif');

const data = new SlashCommandBuilder()
  .setName('bite')
  .setDescription('Bite someone (owner only)')
  .setDMPermission(false)
  .addUserOption((o) => o.setName('user').setDescription('Who to bite').setRequired(true));

async function execute(ctx, i) {
  if (i.user.id !== ctx.config.owner.id) throw new ValidationError('Only the bot owner can use `/bite`.');

  const target = i.options.getUser('user', true);
  const total = ctx.services.bites.record(i.user.id, target.id);

  const embed = ctx.embeds
    .base()
    .setTitle('🦷 Chomp!')
    .setDescription(`<@${i.user.id}> bit <@${target.id}>!\n\n**Bite count:** ${total} ${total === 1 ? 'time' : 'times'}`)
    .setImage('attachment://bite.gif');

  // Public reply (not ephemeral); no pings.
  return i.reply({
    embeds: [embed],
    files: [new AttachmentBuilder(GIF_FILE, { name: 'bite.gif' })],
    allowedMentions: { parse: [] },
  });
}

module.exports = { data, execute, GIF_FILE };
