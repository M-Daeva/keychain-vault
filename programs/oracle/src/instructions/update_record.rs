use {
    anchor_lang::prelude::*,
    base::{error::AuthError, helpers::get_clock_time},
    oracle_api::state::{Config, Record},
};

#[derive(Accounts)]
pub struct UpdateRecord<'info> {
    #[account(
        mut,
        address = config.worker @ AuthError::Unauthorized
    )]
    pub worker: Signer<'info>,

    // === data storage ===
    pub config: Account<'info, Config>,

    #[account(mut)]
    pub record: Account<'info, Record>,
}

impl<'info> UpdateRecord<'info> {
    pub fn update_record(&mut self, data: String) -> Result<()> {
        let Self { record, .. } = self;

        record.set_inner(Record {
            data,
            ts: get_clock_time()?,
        });

        Ok(())
    }
}
