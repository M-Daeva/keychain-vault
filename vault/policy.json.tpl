{
  "keyName": "__KEY_NAME__",
  "signer": "__SIGNER__",
  "allowAddressLookupTables": false,
  "computeBudget": {
    "maxUnitLimit": 200000,
    "maxUnitPriceMicroLamports": 2000000,
    "maxPriorityFeeLamports": 200000
  },
  "rateLimit": {
    "perMinute": 30,
    "perHour": 1200
  },
  "lockdown": {
    "maxRejectionsPerHour": 5
  },
  "instructions": [
    {
      "name": "oracle.update_record",
      "programId": "ETjeCWbPjsV54tER3gatC9XM6C3V9zausPThymreTUMQ",
      "discriminator": [54, 194, 108, 162, 199, 12, 5, 60],
      "accounts": ["$signer", { "pda": ["config"] }, { "pda": ["record"] }],
      "args": [
        {
          "type": "string",
          "maxLen": 32,
          "pattern": "^[0-9]{1,15}(\\.[0-9]{1,9})?$",
          "min": 0,
          "max": 1000000000000,
          "maxDeviationBps": 2000
        }
      ],
      "maxPerTx": 1
    }
  ]
}
