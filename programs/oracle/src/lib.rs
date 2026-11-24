#![allow(unexpected_cfgs)]

pub mod instructions;

use {
    anchor_lang::prelude::*,
    instructions::{init::*, update_config::*, update_record::*},
};

// IDL builder doesn't see ID from cpi package, we need to duplicate it here
declare_id!("ETjeCWbPjsV54tER3gatC9XM6C3V9zausPThymreTUMQ");

#[program]
pub mod oracle {
    use super::*;

    pub fn init(ctx: Context<Init>, worker: Pubkey) -> Result<()> {
        ctx.accounts.init(worker)
    }

    pub fn update_config(ctx: Context<UpdateConfig>, worker: Option<Pubkey>) -> Result<()> {
        ctx.accounts.update_config(worker)
    }

    pub fn update_record(ctx: Context<UpdateRecord>, data: String) -> Result<()> {
        ctx.accounts.update_record(data)
    }
}
