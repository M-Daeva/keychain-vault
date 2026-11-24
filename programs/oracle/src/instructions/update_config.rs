use {
    anchor_lang::prelude::*,
    base::error::AuthError,
    oracle_api::{
        error::CustomError,
        state::{Config, SEED_CONFIG},
    },
};

#[derive(Accounts)]
pub struct UpdateConfig<'info> {
    #[account(constraint = sender.key() == config.admin @ AuthError::Unauthorized)]
    pub sender: Signer<'info>,

    // === data storage ===
    #[account(
        mut,
        seeds = [SEED_CONFIG.as_bytes()],
        bump
    )]
    pub config: Account<'info, Config>,
}

impl<'info> UpdateConfig<'info> {
    pub fn update_config(&mut self, worker: Option<Pubkey>) -> Result<()> {
        let Self { config, .. } = self;

        let mut is_config_updated = false;

        if let Some(x) = worker {
            config.worker = x;
            is_config_updated = true;
        }

        // don't allow empty instructions
        if !is_config_updated {
            Err(CustomError::NoParameters)?;
        }

        Ok(())
    }
}
