import { GetPaymentMethodResponseSchemaDTO } from '../dtos/payments/getPaymentMethod.dto';

export type GetPaymentMethodResponse = GetPaymentMethodResponseSchemaDTO;

export enum CTCartState {
  Active = 'Active',
  Ordered = 'Ordered',
  Frozen = 'Frozen',
}

export enum CTTransactionType {
  Authorization = 'Authorization',
  CancelAuthorization = 'CancelAuthorization',
  Charge = 'Charge',
  Refund = 'Refund',
  Chargeback = 'Chargeback',
}

export enum CTTransactionState {
  Initial = 'Initial',
  Pending = 'Pending',
  Success = 'Success',
  Failure = 'Failure',
}

export type ECTransactionOrderDetailsAddress = {
  address: string;
  additionalAddressInformation: string;
  zip: string;
  city: string;
  country: string;
  firstName: string;
  lastName: string;
};

type ECTransactionOrderDetailsArticleNumber = {
  numberType: string;
  number: string | number;
};

export type ECTransactionOrderDetailsShoppingCartInformation = {
  productName: string;
  quantity: number;
  price: number;
  manufacturer?: string;
  productCategory?: string;
  productImageUrl?: string;
  productUrl?: string;
  articleNumber?: ECTransactionOrderDetailsArticleNumber[];
};

type ECTransactionOrderDetails = {
  orderValue: number;
  orderId: string;
  numberOfProductsInShoppingCart: number;
  withoutFlexprice: boolean;
  // Omitted for express, the shopper enters the address on the easyCredit payment page.
  invoiceAddress?: ECTransactionOrderDetailsAddress;
  shippingAddress?: ECTransactionOrderDetailsAddress;
  shoppingCartInformation: ECTransactionOrderDetailsShoppingCartInformation[];
};

type ECTransactionShopSystem = {
  shopSystemManufacturer: string;
  shopSystemModuleVersion: string;
};

type ECTransactionCustomer = {
  gender?: 'MR' | 'MRS' | 'DIVERS' | 'NO_GENDER';
  firstName: string;
  lastName: string;
  birthDate?: string;
  birthName?: string;
  birthPlace?: string;
  title?: string;
  contact?: {
    email: string;
    mobilePhoneNumber: string;
    phoneNumber: string;
    phoneNumbersConfirmed: boolean;
  };
  bank?: {
    description: string;
    iban: string;
    bic: string;
  };
  employment?: {
    employmentType:
      | 'EMPLOYEE'
      | 'EMPLOYEE_PUBLIC_SECTOR'
      | 'ANGESTELLTER_OEFFENTLICHER_DIENST'
      | 'WORKER'
      | 'CIVIL_SERVANT'
      | 'RETIREE'
      | 'SELF_EMPLOYED'
      | 'UNEMPLOYED'
      | 'SONSTIGES';
    monthlyNetIncome: number;
  };
  companyName?: string;
};

export type ECTransactionCustomerRelationship = {
  customerStatus?: 'NEW_CUSTOMER' | 'EXISTING_CUSTOMER' | 'PREMIUM_CUSTOMER';
  customerSince?: string;
  orderDoneWithLogin?: boolean;
  numberOfOrders: number;
  negativePaymentInformation?: 'NO_PAYMENT_DISRUPTION' | 'PAYMENT_DELAY' | 'PAYMENT_NOT_DONE' | 'NO_INFORMATION';
  riskyItemsInShoppingCart?: boolean;
  logisticsServiceProvider?: string;
};

export type ECTransactionRedirectLinksWithoutAuthorizationCallback = {
  urlSuccess: string;
  urlCancellation: string;
  urlDenial: string;
};

type ECTransactionRedirectLinks = ECTransactionRedirectLinksWithoutAuthorizationCallback & {
  urlAuthorizationCallback: string;
};

export enum ECTransactionPaymentType {
  ECTransactionInstallmentPayment = 'INSTALLMENT_PAYMENT',
  ECTransactionBillPayment = 'BILL_PAYMENT',
}

export type ECWebshopInfo = {
  availability: boolean;
  installmentPaymentActive: boolean;
  minInstallmentValue: number;
  maxInstallmentValue: number;
  billPaymentActive?: boolean;
  minBillingValue?: number;
  maxBillingValue?: number;
};

export type PaymentTypeExclusion = 'cartItems' | 'checkFailed';

export type PaymentTypeAvailability = {
  // Activated for the webshop regardless of the cart amount; not exposed by the API.
  enabled: boolean;
  available: boolean;
  // Set when the cart item check rules this type out; not exposed by the API.
  exclusion?: PaymentTypeExclusion;
  minAmount?: number;
  maxAmount?: number;
  // Set when the merchant limits narrow easyCredit's range; not exposed by the API.
  merchantLimited?: true;
};

export type PaymentTypesAvailability = Record<ECTransactionPaymentType, PaymentTypeAvailability>;

type ECTransactionConsent = {
  sepaMandate: boolean;
  advertisement: boolean;
  dataProcessing: boolean;
  consentToActInOnwnName: boolean;
};

export type ECTransaction = {
  financingTerm?: number;
  orderDetails: ECTransactionOrderDetails;
  shopsystem?: ECTransactionShopSystem;
  customer?: ECTransactionCustomer;
  customerRelationship?: ECTransactionCustomerRelationship;
  redirectLinks: ECTransactionRedirectLinks;
  paymentType?: ECTransactionPaymentType;
  paymentSwitchPossible?: boolean;
  consent?: ECTransactionConsent;
};

export enum ECTransactionDecision {
  POSITIVE = 'POSITIVE',
  NEGATIVE = 'NEGATIVE',
}

export type ECCreatePaymentResponse = {
  technicalTransactionId: string;
  transactionId: string;
  redirectUrl: string;
  transactionInformation: {
    status: string;
    decision: {
      decisionOutcome: string;
      decisionOutcomeText: string;
    };
  };
};

export enum ECTransactionStatus {
  OPEN = 'OPEN',
  PREAUTHORIZED = 'PREAUTHORIZED',
  DECLINED = 'DECLINED',
  AUTHORIZED = 'AUTHORIZED',
  EXPIRED = 'EXPIRED',
}

export type ECGetPaymentResponse = {
  status: ECTransactionStatus;
  decision: {
    transactionId: string;
    // easyCredit sends JSON null for fields that do not apply (for example interest of a bill payment)
    interest?: number | null;
    totalValue?: number | null;
    orderValue: number;
    decisionOutcome: string;
    numberOfInstallments?: number;
    installment?: number;
    lastInstallment?: number;
    mtan?: {
      required: boolean;
      successful: boolean;
    };
    bankAccountCheck?: {
      required: boolean;
    };
  };
  transaction: {
    financingTerm: number;
    orderDetails: {
      orderValue: number;
      orderId: string;
      // Entered by the shopper on the easyCredit page for express.
      invoiceAddress?: Partial<ECTransactionOrderDetailsAddress> | null;
      shippingAddress?: Partial<ECTransactionOrderDetailsAddress> | null;
      shoppingCartInformation?: ECTransactionOrderDetailsShoppingCartInformation[] | null;
    };
    // Data minimization: only the fields the express return takes over are typed, nothing else is read.
    customer?: {
      firstName?: string;
      lastName?: string;
      contact?: {
        email?: string;
        mobilePhoneNumber?: string;
      } | null;
    } | null;
    paymentType?: ECTransactionPaymentType;
    paymentSwitchPossible?: boolean;
  };
};

// PATCH /transaction/{technicalTransactionId} body; easyCredit accepts it only while the transaction is PREAUTHORIZED.
export type ECTransactionUpdate = Pick<
  ECTransactionOrderDetails,
  'orderValue' | 'numberOfProductsInShoppingCart' | 'shoppingCartInformation'
>;

// The PATCH response, the same TransactionSummary that GET returns as decision.
export type ECTransactionSummary = ECGetPaymentResponse['decision'];

type ECTransactionViolation = {
  field: string;
  message: string;
  messageDE: string;
};

export type ECTransactionError = {
  title: string;
  violations: ECTransactionViolation[];
};

export type PaymentResponse = {
  technicalTransactionId: string;
  paymentId: string;
  redirectUrl: string;
  transactionInformation: {
    status: string;
    decision: {
      decisionOutcome: string;
      decisionOutcomeText: string;
    };
  };
};

// The decision of the response has its JSON nulls removed (see handleGetPayment).
export type GetPaymentResponse = Omit<ECGetPaymentResponse, 'decision'> & {
  decision: Omit<ECGetPaymentResponse['decision'], 'interest' | 'totalValue'> & {
    interest?: number;
    totalValue?: number;
  };
  webShopId: string;
  amount: number;
  paymentType?: ECTransactionPaymentType;
};

export type ECRefundPayload = {
  value: number;
  bookingId: string;
};

export type ECGetMerchantTransactionResponse = {
  transactionId: string;
  status: string;
  // Not required in the merchant API, and a missing list says nothing about the bookings.
  bookings?: ECBooking[];
  refundsTotalValue: number;
  orderDetails?: {
    orderId: string;
  };
};

export type ECBookingMessage = {
  messageDE: string;
  messageEN: string;
};

export type ECBooking = {
  bookingType: string;
  uuid: string;
  created: string;
  type: string;
  status: string;
  message?: ECBookingMessage | null;
  amount?: number;
  bookingId?: string;
};
