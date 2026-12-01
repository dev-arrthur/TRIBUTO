// Roles explicitly identified on a CT-e. The queried company's CNPJ alone does not establish its role.
export const CTE_PARTIES = [
  { role: 'freightPayer', field: 'freightPayerCnpj', column: 'freight_payer_cnpj' },
  { role: 'sender', field: 'senderCnpj', column: 'sender_cnpj' },
  { role: 'dispatcher', field: 'dispatcherCnpj', column: 'dispatcher_cnpj' },
  { role: 'receiver', field: 'receiverCnpj', column: 'receiver_cnpj' },
];
