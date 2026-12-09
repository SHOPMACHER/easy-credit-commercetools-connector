import {
  array,
  optional,
  region,
  standardHost,
  standardInteger,
  standardKey,
  standardOneOf,
  standardString,
  standardUrl,
} from './helpers.validators';
import { MAX_WEBSHOP_CACHE_TTL_SECONDS } from '../utils/constant.utils';
import { CAPTURE_TRIGGERS, EXPRESS_BUTTON_VISIBILITIES } from '../types/index.types';

/**
 * Create here your own validators
 */
const envValidators = [
  standardString(
    ['commerceTools', 'clientId'],
    {
      code: 'InValidClientId',
      message: 'Client id should be 24 characters.',
      referencedBy: 'environmentVariables',
    },
    { min: 24, max: 24 },
  ),

  standardString(
    ['commerceTools', 'clientSecret'],
    {
      code: 'InvalidClientSecret',
      message: 'Client secret should be 32 characters.',
      referencedBy: 'environmentVariables',
    },
    { min: 32, max: 32 },
  ),

  standardKey(['commerceTools', 'projectKey'], {
    code: 'InvalidProjectKey',
    message: 'Project key should be a valid string.',
    referencedBy: 'environmentVariables',
  }),

  optional(standardString)(
    ['scope'],
    {
      code: 'InvalidScope',
      message: 'Scope should be at least 2 characters long.',
      referencedBy: 'environmentVariables',
    },
    { min: 2, max: undefined },
  ),

  region(['commerceTools', 'region'], {
    code: 'InvalidRegion',
    message: 'Not a valid region.',
    referencedBy: 'environmentVariables',
  }),

  standardUrl(['commerceTools', 'sessionUrl'], {
    code: 'InvalidSessionUrl',
    message: 'Invalid Session URL.',
    referencedBy: 'environmentVariables',
  }),

  standardString(
    ['easyCredit', 'widgetEnabled'],
    {
      code: 'InvalidWidgetEnabled',
      message: 'Easycredit Widget enabled should be a valid string of either "0" or "1".',
      referencedBy: 'environmentVariables',
    },
    {
      min: 1,
      max: 1,
    },
  ),

  standardOneOf(
    ['easyCredit', 'widgetVisibility'],
    {
      code: 'InvalidWidgetVisibility',
      message: 'Widget visibility should be one of "PDP_AND_CART", "PDP" or "CART".',
      referencedBy: 'environmentVariables',
    },
    ['PDP_AND_CART', 'PDP', 'CART'],
  ),

  standardString(
    ['easyCredit', 'webShopId'],
    {
      code: 'InvalidWebShopId',
      message: 'Easycredit webshop ID should be a valid string',
      referencedBy: 'environmentVariables',
    },
    {
      min: 1,
      max: 30,
    },
  ),

  standardString(
    ['easyCredit', 'apiPassword'],
    {
      code: 'InvalidWebShopId',
      message: 'Easycredit API Password should be a valid string',
      referencedBy: 'environmentVariables',
    },
    {
      min: 1,
      max: 50,
    },
  ),

  standardString(
    ['easyCredit', 'debug'],
    {
      code: 'InvalidDebug',
      message: 'Debug should be a valid string of either "0" or "1".',
      referencedBy: 'environmentVariables',
    },
    {
      min: 1,
      max: 1,
    },
  ),

  standardOneOf(
    ['easyCredit', 'expressButtonEnabled'],
    {
      code: 'InvalidExpressButtonEnabled',
      message: 'Express button enabled should be either "0" or "1".',
      referencedBy: 'environmentVariables',
    },
    ['0', '1'],
  ),

  standardOneOf(
    ['easyCredit', 'expressButtonVisibility'],
    {
      code: 'InvalidExpressButtonVisibility',
      message: 'Express button visibility should be one of "PDP_AND_CART", "PDP" or "CART".',
      referencedBy: 'environmentVariables',
    },
    [...EXPRESS_BUTTON_VISIBILITIES],
  ),

  standardOneOf(
    ['easyCredit', 'captureTrigger'],
    {
      code: 'InvalidCaptureTrigger',
      message: 'Capture trigger should be one of "API" or "CT_SHIPMENT_STATE".',
      referencedBy: 'environmentVariables',
    },
    [...CAPTURE_TRIGGERS],
  ),

  standardOneOf(
    ['easyCredit', 'billPaymentEnabled'],
    {
      code: 'InvalidBillPaymentEnabled',
      message: 'Bill payment enabled should be either "0" or "1".',
      referencedBy: 'environmentVariables',
    },
    ['0', '1'],
  ),

  standardInteger(
    ['easyCredit', 'webshopCacheTtl'],
    {
      code: 'InvalidWebshopCacheTtl',
      message: `Webshop cache TTL should be a whole number of seconds between 0 and ${MAX_WEBSHOP_CACHE_TTL_SECONDS}.`,
      referencedBy: 'environmentVariables',
    },
    { min: 0, max: MAX_WEBSHOP_CACHE_TTL_SECONDS },
  ),

  array(standardKey)(['easyCredit', 'billPaymentExcludedProductTypes'], {
    code: 'InvalidBillPaymentExcludedProductTypes',
    message: 'Bill payment excluded product types should be a comma-separated list of product type keys.',
    referencedBy: 'environmentVariables',
  }),

  array(standardKey)(['easyCredit', 'billPaymentExcludedCustomLineItems'], {
    code: 'InvalidBillPaymentExcludedCustomLineItems',
    message:
      'Bill payment excluded custom line items should be a comma-separated list of custom line item slugs or keys.',
    referencedBy: 'environmentVariables',
  }),

  standardOneOf(
    ['easyCredit', 'installmentPaymentEnabled'],
    {
      code: 'InvalidInstallmentPaymentEnabled',
      message: 'Installment payment enabled should be either "0" or "1".',
      referencedBy: 'environmentVariables',
    },
    ['0', '1'],
  ),

  array(standardKey)(['easyCredit', 'installmentPaymentExcludedProductTypes'], {
    code: 'InvalidInstallmentPaymentExcludedProductTypes',
    message: 'Installment payment excluded product types should be a comma-separated list of product type keys.',
    referencedBy: 'environmentVariables',
  }),

  array(standardKey)(['easyCredit', 'installmentPaymentExcludedCustomLineItems'], {
    code: 'InvalidInstallmentPaymentExcludedCustomLineItems',
    message:
      'Installment payment excluded custom line items should be a comma-separated list of custom line item slugs or keys.',
    referencedBy: 'environmentVariables',
  }),

  array(standardHost)(['easyCredit', 'redirectAllowedHosts'], {
    code: 'InvalidRedirectAllowedHosts',
    message: 'Redirect allowed hosts should be a comma-separated list of host names without scheme, port or path.',
    referencedBy: 'environmentVariables',
  }),
];

export default envValidators;
