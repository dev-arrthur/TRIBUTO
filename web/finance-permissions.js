export const FINANCE_PERMISSIONS = Object.freeze({
  financeRead: ['Consultar cobranças, boletos, ordens de serviço e NFS-e', 'view'],
  financeSync: ['Sincronizar dados da Omie', 'edit'],
  financeReceivableCreate: ['Criar contas a receber', 'edit'],
  financeReceivableEdit: ['Editar contas a receber', 'edit'],
  financeReceivableCancel: ['Cancelar contas a receber elegíveis', 'manage'],
  financeBoletoGenerate: ['Gerar boletos', 'edit'],
  financeBoletoEdit: ['Prorrogar vencimento de boletos', 'edit'],
  financeBoletoCancel: ['Cancelar boletos', 'manage'],
  financeServiceOrderCreate: ['Criar ordens de serviço', 'edit'],
  financeServiceOrderEdit: ['Editar e validar ordens de serviço', 'edit'],
  financeServiceOrderCancel: ['Cancelar ordens de serviço', 'manage'],
  financeNfseIssue: ['Faturar ordens de serviço e emitir NFS-e', 'manage'],
  financeNfseCancel: ['Cancelar NFS-e', 'manage'],
});
export const FINANCE_OPT_INS = Object.freeze(Object.keys(FINANCE_PERMISSIONS).filter(key => key !== 'financeRead'));

export function financeActionChecked(grant, action) {
  return !grant?.blockedActions?.includes(action)
    && (!FINANCE_OPT_INS.includes(action) || grant?.enabledActions?.includes(action) === true);
}
