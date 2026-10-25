use anchor_lang::prelude::*;

pub const MAINNET_ADMIN: Pubkey =
    Pubkey::from_str_const("6yANiqv13yE9TFzj4y3M1zceSdMw77xHegGCnXdJzrAn");
pub const DEVNET_ADMIN: Pubkey =
    Pubkey::from_str_const("AH9JvTDAiQy2zAuFfzteNyUrW5DYoTsTLoeNjXrxTTSt");
pub const LOCALNET_ADMIN: Pubkey =
    Pubkey::from_str_const("Fk5wpZL2pV8AYkMKnEo5TAJ1p88FmUxBbKsZLwpiqWqQ");

pub const SEED_CONFIG: &str = "config";
pub const SEED_RECORD: &str = "record";

pub const DATA_MAX_LEN: usize = 32;

#[account]
#[derive(InitSpace, PartialEq, Debug)]
pub struct Config {
    pub admin: Pubkey,
    pub worker: Pubkey,
}

#[account]
#[derive(InitSpace, PartialEq, Debug, Default)]
pub struct Record {
    #[max_len(DATA_MAX_LEN)]
    pub data: String,
    pub ts: u64,
}
