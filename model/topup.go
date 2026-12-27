package model

import (
	"errors"
	"fmt"
	"maps"
	"math"
	"strconv"
	"strings"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/logger"

	"github.com/shopspring/decimal"
	"golang.org/x/text/currency"
	"gorm.io/gorm"
)

type TopUp struct {
	Id              int     `json:"id"`
	UserId          int     `json:"user_id" gorm:"index"`
	Amount          int64   `json:"amount"`
	Money           float64 `json:"money"`
	PaymentCurrency string  `json:"payment_currency,omitempty" gorm:"type:varchar(3)"`
	TradeNo         string  `json:"trade_no" gorm:"unique;type:varchar(255);index"`
	PaymentMethod   string  `json:"payment_method" gorm:"type:varchar(50)"`
	PaymentProvider string  `json:"payment_provider" gorm:"type:varchar(50);default:''"`
	CreateTime      int64   `json:"create_time"`
	CompleteTime    int64   `json:"complete_time"`
	Status          string  `json:"status"`
	ManualLog       *string `json:"-" gorm:"type:text"`
}

const (
	PaymentMethodStripe       = "stripe"
	PaymentMethodCreem        = "creem"
	PaymentMethodPlatega      = "platega"
	PaymentMethodWaffo        = "waffo"
	PaymentMethodWaffoPancake = "waffo_pancake"
	PaymentMethodBalance      = "balance"
)

const (
	PaymentProviderEpay         = "epay"
	PaymentProviderStripe       = "stripe"
	PaymentProviderCreem        = "creem"
	PaymentProviderPlatega      = "platega"
	PaymentProviderWaffo        = "waffo"
	PaymentProviderWaffoPancake = "waffo_pancake"
	PaymentProviderBalance      = "balance"
)

var (
	ErrPaymentMethodMismatch = errors.New("payment method mismatch")
	ErrTopUpNotFound         = errors.New("topup not found")
	ErrTopUpStatusInvalid    = errors.New("topup status invalid")
	// The quota errors reach the web console, so they carry message keys.
	ErrInvalidTopUpQuota        error = common.NewMessage("Invalid top-up quota")
	ErrTopUpQuotaLimitExceeded  error = common.NewMessage("Top-up quota limit exceeded")
	ErrWalletQuotaLimitExceeded error = common.NewMessage("Wallet quota limit exceeded")
)

// PaymentCurrencyCode records the unit of Money only when the order supplies it.
// Never infer a historical payment currency from today's display settings.
func PaymentCurrencyCode(raw string) string {
	unit, err := currency.ParseISO(strings.TrimSpace(raw))
	if err != nil || unit.String() == "XXX" || unit.String() == "XTS" {
		return ""
	}
	return unit.String()
}

// Stripe's final checkout total includes discounts and taxes. Only associate
// the currency with that total, never with the plan price or the units credited.
func (topUp *TopUp) setStripePayment(total, code string) {
	code = PaymentCurrencyCode(code)
	if code == "" {
		return
	}
	// Event.GetObjectValue may format large integral amounts in exponent notation.
	minor, err := strconv.ParseFloat(total, 64)
	if err != nil || minor < 0 || minor > common.MaxWalletQuota || math.Trunc(minor) != minor {
		return
	}
	// Stripe's charge units differ from display precision (e.g. IDR, ISK,
	// UGX). Use the provider's rules at https://docs.stripe.com/currencies.
	scale := int32(2)
	switch code {
	case "BIF", "CLP", "DJF", "GNF", "JPY", "KMF", "KRW", "MGA", "PYG", "RWF", "VND", "VUV", "XAF", "XOF", "XPF":
		scale = 0
	case "BHD", "JOD", "KWD", "OMR", "TND":
		scale = 3
	}
	topUp.Money = decimal.New(int64(minor), -scale).InexactFloat64()
	topUp.PaymentCurrency = code
}

func (topUp *TopUp) Insert() error {
	var err = DB.Create(topUp).Error
	return err
}

func topUpQuotaMaxCurrent(creditedQuota int) (int, error) {
	if creditedQuota <= 0 || creditedQuota > common.MaxWalletQuota {
		return 0, ErrInvalidTopUpQuota
	}
	return common.MaxWalletQuota - creditedQuota, nil
}

// ValidateTopUpQuotaCapacity performs the user-facing pre-payment check. The
// settlement path repeats the same invariant with an atomic conditional
// update, because the wallet balance can change after checkout creation.
func ValidateTopUpQuotaCapacity(userId int, creditedQuota int) error {
	maxCurrentQuota, err := topUpQuotaMaxCurrent(creditedQuota)
	if err != nil {
		return err
	}

	var user User
	if err := DB.Select("quota").Where("id = ?", userId).First(&user).Error; err != nil {
		return err
	}
	if user.Quota > maxCurrentQuota {
		return ErrTopUpQuotaLimitExceeded
	}
	return nil
}

// creditTopUpQuota atomically enforces the wallet ceiling while adding quota.
// Keeping the predicate and increment in one UPDATE prevents two
// concurrent callbacks from both passing a separate read/check.
func creditTopUpQuota(tx *gorm.DB, userId int, creditedQuota int, updates map[string]any) error {
	maxCurrentQuota, err := topUpQuotaMaxCurrent(creditedQuota)
	if err != nil {
		return err
	}

	updateFields := make(map[string]any, len(updates)+1)
	maps.Copy(updateFields, updates)
	updateFields["quota"] = gorm.Expr("quota + ?", creditedQuota)

	result := tx.Model(&User{}).
		Where("id = ? AND quota <= ?", userId, maxCurrentQuota).
		Updates(updateFields)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 1 {
		return nil
	}

	var count int64
	if err := tx.Model(&User{}).Where("id = ?", userId).Count(&count).Error; err != nil {
		return err
	}
	if count == 0 {
		return gorm.ErrRecordNotFound
	}
	return ErrTopUpQuotaLimitExceeded
}

func (topUp *TopUp) Update() error {
	var err = DB.Save(topUp).Error
	return err
}

func GetTopUpByTradeNo(tradeNo string) *TopUp {
	topUp, _ := FindTopUpByTradeNo(tradeNo)
	return topUp
}

// FindTopUpByTradeNo returns the top-up order tradeNo, or nil with a nil error when there is none.
// A database error is returned, so a payment callback can be retried instead of being dropped as if
// the order did not exist.
func FindTopUpByTradeNo(tradeNo string) (*TopUp, error) {
	var topUp TopUp
	if err := DB.Where("trade_no = ?", tradeNo).First(&topUp).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		}
		return nil, err
	}
	return &topUp, nil
}

func UpdatePendingTopUpStatus(tradeNo string, expectedPaymentProvider string, targetStatus string) error {
	if tradeNo == "" {
		return errors.New("payment order number not provided")
	}

	refCol := "`trade_no`"
	if common.UsingMainDatabase(common.DatabaseTypePostgreSQL) {
		refCol = `"trade_no"`
	}

	return DB.Transaction(func(tx *gorm.DB) error {
		topUp := &TopUp{}
		if err := lockForUpdate(tx).Where(refCol+" = ?", tradeNo).First(topUp).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrTopUpNotFound
			}
			return err
		}
		if expectedPaymentProvider != "" && topUp.PaymentProvider != expectedPaymentProvider {
			return ErrPaymentMethodMismatch
		}
		if topUp.Status != common.TopUpStatusPending {
			return ErrTopUpStatusInvalid
		}

		topUp.Status = targetStatus
		return tx.Save(topUp).Error
	})
}

// FormatPaymentAmount uses the same decimal rounding as Epay checkout and
// verification. Keep other providers' existing two-decimal log formatting.
func FormatPaymentAmount(provider string, money float64) string {
	if provider == PaymentProviderEpay {
		return decimal.NewFromFloat(money).StringFixed(2)
	}
	return fmt.Sprintf("%.2f", money)
}

// RechargeEpay locks the order, validates its status, marks it successful, and credits the user's quota
// in one transaction. Concurrent or duplicate callbacks credit an order at most once, even across instances.
// alreadyDone is true for an idempotent callback on an already completed order.
// The in-process LockOrder is an optimization; the database row lock guarantees correctness.
func RechargeEpay(tradeNo string, actualPaymentMethod string, callerIp string) (alreadyDone bool, err error) {
	if tradeNo == "" {
		return false, errors.New("payment order number not provided")
	}

	refCol := "`trade_no`"
	if common.UsingMainDatabase(common.DatabaseTypePostgreSQL) {
		refCol = `"trade_no"`
	}

	var quotaToAdd int
	topUp := &TopUp{}
	err = DB.Transaction(func(tx *gorm.DB) error {
		if err := lockForUpdate(tx).Where(refCol+" = ?", tradeNo).First(topUp).Error; err != nil {
			return ErrTopUpNotFound
		}
		if topUp.PaymentProvider != PaymentProviderEpay {
			return ErrPaymentMethodMismatch
		}
		if topUp.Status == common.TopUpStatusSuccess {
			alreadyDone = true
			return nil
		}
		if topUp.Status != common.TopUpStatusPending {
			return ErrTopUpStatusInvalid
		}
		if actualPaymentMethod != "" && topUp.PaymentMethod != actualPaymentMethod {
			topUp.PaymentMethod = actualPaymentMethod
		}
		var quotaErr error
		quotaToAdd, quotaErr = common.WalletQuotaFromDecimalStrict(
			decimal.NewFromInt(topUp.Amount).Mul(decimal.NewFromFloat(common.QuotaPerUnit)),
		)
		if quotaErr != nil || quotaToAdd <= 0 {
			return ErrInvalidTopUpQuota
		}
		topUp.CompleteTime = common.GetTimestamp()
		topUp.Status = common.TopUpStatusSuccess
		if err := tx.Save(topUp).Error; err != nil {
			return err
		}
		return creditTopUpQuota(tx, topUp.UserId, quotaToAdd, nil)
	})
	if err != nil {
		if !errors.Is(err, ErrTopUpNotFound) && !errors.Is(err, ErrPaymentMethodMismatch) && !errors.Is(err, ErrTopUpStatusInvalid) {
			common.SysError(common.LogText("epay topup failed: %s", err.Error()))
		}
		return false, err
	}
	if alreadyDone {
		return true, nil
	}
	invalidateCommittedUserQuota(topUp.UserId)

	paid := FormatPaymentAmount(topUp.PaymentProvider, topUp.Money)
	common.SysLog(common.LogText("Epay top-up succeeded trade_no=%s user_id=%d quota_to_add=%d money=%s", topUp.TradeNo, topUp.UserId, quotaToAdd, paid))
	RecordTopupLog(topUp.UserId, logger.QuotaMessage("Online top-up succeeded, amount added: {{quota}}, payment amount: {{amount}}", map[string]any{"amount": paid}, map[string]int{"quota": quotaToAdd}), callerIp, topUp.PaymentMethod, PaymentProviderEpay)
	return false, nil
}

func Recharge(referenceId, customerId, callerIp string) error {
	return RechargeStripe(referenceId, customerId, callerIp, "", "")
}

func RechargeStripe(referenceId, customerId, callerIp, total, code string) (err error) {
	if referenceId == "" {
		return errors.New("payment order number not provided")
	}

	var quota int
	topUp := &TopUp{}

	refCol := "`trade_no`"
	if common.UsingMainDatabase(common.DatabaseTypePostgreSQL) {
		refCol = `"trade_no"`
	}

	err = DB.Transaction(func(tx *gorm.DB) error {
		err := lockForUpdate(tx).Where(refCol+" = ?", referenceId).First(topUp).Error
		if err != nil {
			return errors.New("top-up order not found")
		}

		if topUp.PaymentProvider != PaymentProviderStripe {
			return ErrPaymentMethodMismatch
		}

		if topUp.Status != common.TopUpStatusPending {
			return errors.New("invalid top-up order status")
		}

		topUp.setStripePayment(total, code)
		topUp.CompleteTime = common.GetTimestamp()
		topUp.Status = common.TopUpStatusSuccess
		err = tx.Save(topUp).Error
		if err != nil {
			return err
		}

		// Stripe charged Amount units of the fixed StripePriceId, so the credit is exactly Amount units.
		// Money is not used: orders created before this rule stored Money = Amount * top-up group ratio.
		quota, err = common.WalletQuotaFromDecimalStrict(
			decimal.NewFromInt(topUp.Amount).Mul(decimal.NewFromFloat(common.QuotaPerUnit)),
		)
		if err != nil || quota <= 0 {
			return ErrInvalidTopUpQuota
		}
		// An empty customerId keeps the user's Stripe customer: the payer of a session the gateway
		// did not create for this order is not linked to the order owner.
		updates := map[string]any{}
		if customerId != "" {
			updates["stripe_customer"] = customerId
		}
		return creditTopUpQuota(tx, topUp.UserId, quota, updates)
	})

	if err != nil {
		common.SysError(common.LogText("topup failed: %s", err.Error()))
		return errors.New("top-up failed")
	}
	invalidateCommittedUserQuota(topUp.UserId)

	RecordTopupLog(topUp.UserId, logger.QuotaMessage("Online top-up succeeded, amount added: {{quota}}, payment amount: {{amount}}", map[string]any{"amount": fmt.Sprintf("%.2f", topUp.Money)}, map[string]int{"quota": quota}), callerIp, topUp.PaymentMethod, PaymentMethodStripe)

	return nil
}

// topUpQueryWindowSeconds limits the top-up history query window in seconds.
const topUpQueryWindowSeconds int64 = 30 * 24 * 60 * 60

// topUpQueryCutoff returns the earliest permitted create_time as a Unix timestamp in seconds.
func topUpQueryCutoff() int64 {
	return common.GetTimestamp() - topUpQueryWindowSeconds
}

func GetUserTopUps(userId int, pageInfo *common.PageInfo) (topups []*TopUp, total int64, err error) {
	// Start transaction
	tx := DB.Begin()
	if tx.Error != nil {
		return nil, 0, tx.Error
	}
	defer func() {
		if r := recover(); r != nil {
			tx.Rollback()
		}
	}()

	cutoff := topUpQueryCutoff()

	// Get total count within transaction
	err = tx.Model(&TopUp{}).Where("user_id = ? AND create_time >= ?", userId, cutoff).Count(&total).Error
	if err != nil {
		tx.Rollback()
		return nil, 0, err
	}

	// Get paginated topups within same transaction
	err = tx.Where("user_id = ? AND create_time >= ?", userId, cutoff).Order("id desc").Limit(pageInfo.GetPageSize()).Offset(pageInfo.GetStartIdx()).Find(&topups).Error
	if err != nil {
		tx.Rollback()
		return nil, 0, err
	}

	// Commit transaction
	if err = tx.Commit().Error; err != nil {
		return nil, 0, err
	}

	return topups, total, nil
}

// GetAllTopUps lists top-ups across the platform for administrators, with no time limit.
func GetAllTopUps(pageInfo *common.PageInfo) (topups []*TopUp, total int64, err error) {
	tx := DB.Begin()
	if tx.Error != nil {
		return nil, 0, tx.Error
	}
	defer func() {
		if r := recover(); r != nil {
			tx.Rollback()
		}
	}()

	if err = tx.Model(&TopUp{}).Count(&total).Error; err != nil {
		tx.Rollback()
		return nil, 0, err
	}

	if err = tx.Order("id desc").Limit(pageInfo.GetPageSize()).Offset(pageInfo.GetStartIdx()).Find(&topups).Error; err != nil {
		tx.Rollback()
		return nil, 0, err
	}

	if err = tx.Commit().Error; err != nil {
		return nil, 0, err
	}

	return topups, total, nil
}

// searchTopUpCountHardLimit caps the count for top-up searches so an unbounded COUNT
// on a large table cannot cause a denial of service.
const searchTopUpCountHardLimit = 10000

// Limit the rows entering COUNT, since LIMIT on the aggregate itself only
// limits its single result row. Keep the original query for pagination.
func countTopUpMatches(tx, query *gorm.DB, total *int64) error {
	matches := query.Session(&gorm.Session{}).Select("id").Limit(searchTopUpCountHardLimit)
	return tx.Table("(?) AS topup_matches", matches).Count(total).Error
}

// SearchUserTopUps searches a user's top-ups by order number.
func SearchUserTopUps(userId int, keyword string, pageInfo *common.PageInfo) (topups []*TopUp, total int64, err error) {
	tx := DB.Begin()
	if tx.Error != nil {
		return nil, 0, tx.Error
	}
	defer func() {
		if r := recover(); r != nil {
			tx.Rollback()
		}
	}()

	query := tx.Model(&TopUp{}).Where("user_id = ? AND create_time >= ?", userId, topUpQueryCutoff())
	if keyword != "" {
		pattern, perr := sanitizeLikePattern(keyword)
		if perr != nil {
			tx.Rollback()
			return nil, 0, perr
		}
		query = query.Where("trade_no LIKE ? ESCAPE '!'", pattern)
	}

	if err = countTopUpMatches(tx, query, &total); err != nil {
		tx.Rollback()
		common.SysError(common.LogText("failed to count search topups: %s", err.Error()))
		return nil, 0, common.NewMessage("Failed to search top-up records")
	}

	if err = query.Order("id desc").Limit(pageInfo.GetPageSize()).Offset(pageInfo.GetStartIdx()).Find(&topups).Error; err != nil {
		tx.Rollback()
		common.SysError(common.LogText("failed to search topups: %s", err.Error()))
		return nil, 0, common.NewMessage("Failed to search top-up records")
	}

	if err = tx.Commit().Error; err != nil {
		return nil, 0, err
	}
	return topups, total, nil
}

// SearchAllTopUps searches all users' top-ups by order number for administrators, with no time limit.
func SearchAllTopUps(keyword string, pageInfo *common.PageInfo) (topups []*TopUp, total int64, err error) {
	tx := DB.Begin()
	if tx.Error != nil {
		return nil, 0, tx.Error
	}
	defer func() {
		if r := recover(); r != nil {
			tx.Rollback()
		}
	}()

	query := tx.Model(&TopUp{})
	if keyword != "" {
		pattern, perr := sanitizeLikePattern(keyword)
		if perr != nil {
			tx.Rollback()
			return nil, 0, perr
		}
		query = query.Where("trade_no LIKE ? ESCAPE '!'", pattern)
	}

	if err = countTopUpMatches(tx, query, &total); err != nil {
		tx.Rollback()
		common.SysError(common.LogText("failed to count search topups: %s", err.Error()))
		return nil, 0, common.NewMessage("Failed to search top-up records")
	}

	if err = query.Order("id desc").Limit(pageInfo.GetPageSize()).Offset(pageInfo.GetStartIdx()).Find(&topups).Error; err != nil {
		tx.Rollback()
		common.SysError(common.LogText("failed to search topups: %s", err.Error()))
		return nil, 0, common.NewMessage("Failed to search top-up records")
	}

	if err = tx.Commit().Error; err != nil {
		return nil, 0, err
	}
	return topups, total, nil
}

// ManualCompleteTopUp lets an administrator complete an order and credit the user.
func ManualCompleteTopUp(tradeNo, callerIp, requestID string) error {
	if tradeNo == "" {
		return common.NewMessage("Order number not provided")
	}

	refCol := "`trade_no`"
	if common.UsingMainDatabase(common.DatabaseTypePostgreSQL) {
		refCol = `"trade_no"`
	}

	var topUp TopUp
	creditWritten := false
	err := DB.Transaction(func(tx *gorm.DB) error {
		// Lock the order to prevent concurrent manual credits.
		if err := lockForUpdate(tx).Where(refCol+" = ?", tradeNo).First(&topUp).Error; err != nil {
			return common.NewMessage("Top-up order does not exist")
		}

		if topUp.PaymentProvider == PaymentProviderPlatega {
			return ErrPaymentMethodMismatch
		}
		// A repeated POST may still have a history entry to deliver.
		if topUp.Status == common.TopUpStatusSuccess {
			return nil
		}

		if topUp.Status != common.TopUpStatusPending {
			return common.NewMessage("Order is not pending payment and cannot be completed")
		}

		// Convert the order value to quota as the provider's own settlement does:
		// Creem stores the integer quota credit directly in Amount, as RechargeCreem credits it.
		// Other providers, such as Epay and Stripe, store the purchased units in Amount; Money is
		// the charge, never the credit (older Stripe orders stored Amount * top-up group ratio there).
		var quotaToAdd int
		var quotaErr error
		switch topUp.PaymentProvider {
		case PaymentProviderCreem:
			quotaToAdd, quotaErr = common.WalletQuotaFromDecimalStrict(decimal.NewFromInt(topUp.Amount))
		default:
			quotaToAdd, quotaErr = common.WalletQuotaFromDecimalStrict(
				decimal.NewFromInt(topUp.Amount).Mul(decimal.NewFromFloat(common.QuotaPerUnit)),
			)
		}
		if quotaErr != nil || quotaToAdd <= 0 {
			return ErrInvalidTopUpQuota
		}

		if err := creditTopUpQuota(tx, topUp.UserId, quotaToAdd, nil); err != nil {
			return err
		}
		var user User
		if err := tx.Select("username").First(&user, topUp.UserId).Error; err != nil {
			return err
		}
		content := logger.QuotaMessage(manualCreditMessage, map[string]any{"amount": FormatPaymentAmount(topUp.PaymentProvider, topUp.Money)}, map[string]int{"quota": quotaToAdd})
		entry := newTopUpLog(topUp.UserId, user.Username, content, callerIp, topUp.PaymentMethod, "admin")
		entry.RequestId = requestID
		ensureLogRequestId(entry)
		requestID = entry.RequestId
		topUp.CompleteTime = entry.CreatedAt
		topUp.Status = common.TopUpStatusSuccess
		event := manualCreditLog{OrderID: topUp.Id, RequestID: entry.RequestId, Quota: quotaToAdd, Separate: DB != LOG_DB, Entry: entry}
		if err := event.validate(&topUp, entry); err != nil {
			return err
		}
		data, err := common.Marshal(event)
		if err != nil {
			return err
		}
		snapshot := string(data)
		topUp.ManualLog = &snapshot
		err = requireWalletWrite(tx.Model(&TopUp{}).Where("id = ? AND status = ?", topUp.Id, common.TopUpStatusPending).
			Updates(map[string]any{"status": topUp.Status, "complete_time": topUp.CompleteTime, "manual_log": snapshot}))
		creditWritten = err == nil
		return err
	})

	// Losing the COMMIT acknowledgement does not imply a rollback.
	if creditWritten {
		invalidateCommittedUserQuota(topUp.UserId)
		if err != nil {
			common.SysError(common.LogText("manual credit commit unconfirmed for order %d, request %s", topUp.Id, requestID))
		}
	}
	if err != nil {
		return err
	}
	// A log outage must never prompt a second credit.
	if topUp.ManualLog != nil {
		if err := topUp.deliverManualLog(creditWritten, "", "", ""); err != nil {
			common.SysError(common.LogText("manual credit committed, history unconfirmed for order %d: %s", topUp.Id, err.Error()))
		}
	}
	return nil
}

func RechargeCreem(referenceId string, customerEmail string, customerName string, callerIp string) (err error) {
	if referenceId == "" {
		return errors.New("payment order number not provided")
	}

	var quota int
	topUp := &TopUp{}

	refCol := "`trade_no`"
	if common.UsingMainDatabase(common.DatabaseTypePostgreSQL) {
		refCol = `"trade_no"`
	}

	err = DB.Transaction(func(tx *gorm.DB) error {
		err := lockForUpdate(tx).Where(refCol+" = ?", referenceId).First(topUp).Error
		if err != nil {
			return errors.New("top-up order not found")
		}

		if topUp.PaymentProvider != PaymentProviderCreem {
			return ErrPaymentMethodMismatch
		}

		if topUp.Status != common.TopUpStatusPending {
			return errors.New("invalid top-up order status")
		}

		topUp.CompleteTime = common.GetTimestamp()
		topUp.Status = common.TopUpStatusSuccess
		err = tx.Save(topUp).Error
		if err != nil {
			return err
		}

		// Creem stores the integer quota credit directly in Amount.
		quota, err = common.WalletQuotaFromDecimalStrict(decimal.NewFromInt(topUp.Amount))
		if err != nil || quota <= 0 {
			return ErrInvalidTopUpQuota
		}

		// Build the update fields, preferring the email address and falling back to the username.
		updateFields := map[string]any{}

		// Copy the customer's email only if the user does not already have one.
		if customerEmail != "" {
			// Check the user's current email first.
			var user User
			err = tx.Where("id = ?", topUp.UserId).First(&user).Error
			if err != nil {
				return err
			}

			// Use the address provided at checkout, stored lowercase like every
			// account address, unless another account already uses it in any
			// letter case. The payment is credited either way.
			email := NormalizeEmail(customerEmail)
			if user.Email == "" && common.Validate.Var(email, "email") == nil {
				if err := lockNormalizedEmail(tx, email); err != nil {
					return err
				}
				err = ensureEmailAvailableWithTx(tx, email, user.Id)
				if err != nil && !errors.Is(err, ErrEmailAlreadyTaken) {
					return err
				}
				if err == nil {
					updateFields["email"] = email
				}
			}
		}

		return creditTopUpQuota(tx, topUp.UserId, quota, updateFields)
	})

	if err != nil {
		common.SysError(common.LogText("creem topup failed: %s", err.Error()))
		return errors.New("top-up failed")
	}
	invalidateCommittedUserQuota(topUp.UserId)

	RecordTopupLog(topUp.UserId, logger.QuotaMessage("{{provider}} top-up succeeded, amount added: {{quota}}, payment amount: {{amount}}", map[string]any{"provider": "Creem", "amount": fmt.Sprintf("%.2f", topUp.Money)}, map[string]int{"quota": quota}), callerIp, topUp.PaymentMethod, PaymentMethodCreem)

	return nil
}

// waffoPaymentCanCompleteTopUp reports whether a signature-verified Waffo or Waffo Pancake payment
// confirmation may complete an order in this status. Besides pending orders it accepts orders the
// gateway marked failed or expired on its own: an order-creation error with an unknown outcome or a
// closed payment attempt does not prove the customer was not charged, and the provider's success
// notification is the authority. Completed orders are short-circuited by the caller, so a payment
// is still credited at most once.
func waffoPaymentCanCompleteTopUp(status string) bool {
	switch status {
	case common.TopUpStatusPending, common.TopUpStatusFailed, common.TopUpStatusExpired:
		return true
	default:
		return false
	}
}

func RechargeWaffo(tradeNo string, callerIp string) (err error) {
	if tradeNo == "" {
		return errors.New("payment order number not provided")
	}

	var quotaToAdd int
	topUp := &TopUp{}

	refCol := "`trade_no`"
	if common.UsingMainDatabase(common.DatabaseTypePostgreSQL) {
		refCol = `"trade_no"`
	}

	err = DB.Transaction(func(tx *gorm.DB) error {
		err := lockForUpdate(tx).Where(refCol+" = ?", tradeNo).First(topUp).Error
		if err != nil {
			return errors.New("top-up order not found")
		}

		if topUp.PaymentProvider != PaymentProviderWaffo {
			return ErrPaymentMethodMismatch
		}

		if topUp.Status == common.TopUpStatusSuccess {
			return nil // Already completed; no further action is needed.
		}

		if !waffoPaymentCanCompleteTopUp(topUp.Status) {
			return errors.New("invalid top-up order status")
		}

		quotaToAdd, err = common.WalletQuotaFromDecimalStrict(
			decimal.NewFromInt(topUp.Amount).Mul(decimal.NewFromFloat(common.QuotaPerUnit)),
		)
		if err != nil || quotaToAdd <= 0 {
			return ErrInvalidTopUpQuota
		}

		topUp.CompleteTime = common.GetTimestamp()
		topUp.Status = common.TopUpStatusSuccess
		if err := tx.Save(topUp).Error; err != nil {
			return err
		}

		return creditTopUpQuota(tx, topUp.UserId, quotaToAdd, nil)
	})

	if err != nil {
		common.SysError(common.LogText("waffo topup failed: %s", err.Error()))
		return errors.New("top-up failed")
	}
	invalidateCommittedUserQuota(topUp.UserId)

	if quotaToAdd > 0 {
		RecordTopupLog(topUp.UserId, logger.QuotaMessage("{{provider}} top-up succeeded, amount added: {{quota}}, payment amount: {{amount}}", map[string]any{"provider": "Waffo", "amount": fmt.Sprintf("%.2f", topUp.Money)}, map[string]int{"quota": quotaToAdd}), callerIp, topUp.PaymentMethod, PaymentMethodWaffo)
	}

	return nil
}

func RechargeWaffoPancake(tradeNo string) (err error) {
	if tradeNo == "" {
		return errors.New("payment order number not provided")
	}

	var quotaToAdd int
	topUp := &TopUp{}

	refCol := "`trade_no`"
	if common.UsingMainDatabase(common.DatabaseTypePostgreSQL) {
		refCol = `"trade_no"`
	}

	err = DB.Transaction(func(tx *gorm.DB) error {
		err := lockForUpdate(tx).Where(refCol+" = ?", tradeNo).First(topUp).Error
		if err != nil {
			return errors.New("top-up order not found")
		}

		if topUp.PaymentProvider != PaymentProviderWaffoPancake {
			return ErrPaymentMethodMismatch
		}

		if topUp.Status == common.TopUpStatusSuccess {
			return nil
		}

		if !waffoPaymentCanCompleteTopUp(topUp.Status) {
			return errors.New("invalid top-up order status")
		}

		quotaToAdd, err = common.WalletQuotaFromDecimalStrict(
			decimal.NewFromInt(topUp.Amount).Mul(decimal.NewFromFloat(common.QuotaPerUnit)),
		)
		if err != nil || quotaToAdd <= 0 {
			return ErrInvalidTopUpQuota
		}

		topUp.CompleteTime = common.GetTimestamp()
		topUp.Status = common.TopUpStatusSuccess
		if err := tx.Save(topUp).Error; err != nil {
			return err
		}

		return creditTopUpQuota(tx, topUp.UserId, quotaToAdd, nil)
	})

	if err != nil {
		common.SysError(common.LogText("waffo pancake topup failed: %s", err.Error()))
		return errors.New("top-up failed")
	}
	invalidateCommittedUserQuota(topUp.UserId)

	if quotaToAdd > 0 {
		RecordLog(topUp.UserId, LogTypeTopup, logger.QuotaMessage("{{provider}} top-up succeeded, amount added: {{quota}}, payment amount: {{amount}}", map[string]any{"provider": "Waffo Pancake", "amount": fmt.Sprintf("%.2f", topUp.Money)}, map[string]int{"quota": quotaToAdd}))
	}

	return nil
}
