package model

import (
	"database/sql"
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/logger"
	"github.com/SuperMind/supermind/pkg/cachex"
	"github.com/SuperMind/supermind/setting/operation_setting"
	"github.com/samber/hot"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// Subscription duration units
const (
	SubscriptionDurationYear   = "year"
	SubscriptionDurationMonth  = "month"
	SubscriptionDurationDay    = "day"
	SubscriptionDurationHour   = "hour"
	SubscriptionDurationCustom = "custom"
)

// Subscription quota reset period
const (
	SubscriptionResetNever   = "never"
	SubscriptionResetDaily   = "daily"
	SubscriptionResetWeekly  = "weekly"
	SubscriptionResetMonthly = "monthly"
	SubscriptionResetCustom  = "custom"
)

var (
	ErrSubscriptionOrderNotFound      = errors.New("subscription order not found")
	ErrSubscriptionOrderStatusInvalid = errors.New("subscription order status invalid")
	ErrSubscriptionPlanNotFound       = common.NewMessage("Subscription plan not found")
	ErrSubscriptionPlanInUse          = common.NewMessage("This plan has subscriptions or pending orders. Disable it to stop new purchases.")
	ErrSubscriptionPlanDisabled       = common.NewMessage("Subscription plan is not enabled")
	ErrSubscriptionPriceChanged       = common.NewMessage("The payment amount changed. Review the new price and confirm again.")
)

const (
	subscriptionPlanCacheNamespace     = "supermind:subscription_plan:v1"
	subscriptionPlanInfoCacheNamespace = "supermind:subscription_plan_info:v1"
)

var (
	subscriptionPlanCacheOnce     sync.Once
	subscriptionPlanInfoCacheOnce sync.Once

	subscriptionPlanCache     *cachex.HybridCache[SubscriptionPlan]
	subscriptionPlanInfoCache *cachex.HybridCache[SubscriptionPlanInfo]
)

func subscriptionPlanCacheTTL() time.Duration {
	ttlSeconds := common.GetEnvOrDefault("SUBSCRIPTION_PLAN_CACHE_TTL", 300)
	if ttlSeconds <= 0 {
		ttlSeconds = 300
	}
	return time.Duration(ttlSeconds) * time.Second
}

func subscriptionPlanInfoCacheTTL() time.Duration {
	ttlSeconds := common.GetEnvOrDefault("SUBSCRIPTION_PLAN_INFO_CACHE_TTL", 120)
	if ttlSeconds <= 0 {
		ttlSeconds = 120
	}
	return time.Duration(ttlSeconds) * time.Second
}

func subscriptionPlanCacheCapacity() int {
	capacity := common.GetEnvOrDefault("SUBSCRIPTION_PLAN_CACHE_CAP", 5000)
	if capacity <= 0 {
		capacity = 5000
	}
	return capacity
}

func subscriptionPlanInfoCacheCapacity() int {
	capacity := common.GetEnvOrDefault("SUBSCRIPTION_PLAN_INFO_CACHE_CAP", 10000)
	if capacity <= 0 {
		capacity = 10000
	}
	return capacity
}

func getSubscriptionPlanCache() *cachex.HybridCache[SubscriptionPlan] {
	subscriptionPlanCacheOnce.Do(func() {
		ttl := subscriptionPlanCacheTTL()
		subscriptionPlanCache = cachex.NewHybridCache[SubscriptionPlan](cachex.HybridCacheConfig[SubscriptionPlan]{
			Namespace: cachex.Namespace(subscriptionPlanCacheNamespace),
			Redis:     common.RDB,
			RedisEnabled: func() bool {
				return common.RedisEnabled && common.RDB != nil
			},
			RedisCodec: cachex.JSONCodec[SubscriptionPlan]{},
			Memory: func() *hot.HotCache[string, SubscriptionPlan] {
				return hot.NewHotCache[string, SubscriptionPlan](hot.LRU, subscriptionPlanCacheCapacity()).
					WithTTL(ttl).
					WithJanitor().
					Build()
			},
		})
	})
	return subscriptionPlanCache
}

func getSubscriptionPlanInfoCache() *cachex.HybridCache[SubscriptionPlanInfo] {
	subscriptionPlanInfoCacheOnce.Do(func() {
		ttl := subscriptionPlanInfoCacheTTL()
		subscriptionPlanInfoCache = cachex.NewHybridCache[SubscriptionPlanInfo](cachex.HybridCacheConfig[SubscriptionPlanInfo]{
			Namespace: cachex.Namespace(subscriptionPlanInfoCacheNamespace),
			Redis:     common.RDB,
			RedisEnabled: func() bool {
				return common.RedisEnabled && common.RDB != nil
			},
			RedisCodec: cachex.JSONCodec[SubscriptionPlanInfo]{},
			Memory: func() *hot.HotCache[string, SubscriptionPlanInfo] {
				return hot.NewHotCache[string, SubscriptionPlanInfo](hot.LRU, subscriptionPlanInfoCacheCapacity()).
					WithTTL(ttl).
					WithJanitor().
					Build()
			},
		})
	})
	return subscriptionPlanInfoCache
}

func subscriptionPlanCacheKey(id int) string {
	if id <= 0 {
		return ""
	}
	return strconv.Itoa(id)
}

// InvalidateSubscriptionPlanCache drops a plan written on this node from the
// cache and tells the other nodes to drop their copies.
func InvalidateSubscriptionPlanCache(planId int) {
	if planId <= 0 {
		return
	}
	cache := getSubscriptionPlanCache()
	_, _ = cache.DeleteMany([]string{subscriptionPlanCacheKey(planId)})
	infoCache := getSubscriptionPlanInfoCache()
	_ = infoCache.Purge()
	BumpSyncTopic(SyncTopicSubscriptionPlans)
}

// PurgeSubscriptionPlanCache drops every cached plan, so the next reads load
// them from the database.
func PurgeSubscriptionPlanCache() error {
	if err := getSubscriptionPlanCache().Purge(); err != nil {
		return err
	}
	return getSubscriptionPlanInfoCache().Purge()
}

// Subscription plan
type SubscriptionPlan struct {
	Id int `json:"id"`

	Title    string `json:"title" gorm:"type:varchar(128);not null"`
	Subtitle string `json:"subtitle" gorm:"type:varchar(255);default:''"`

	// Display money amount (follow existing code style: float64 for money)
	PriceAmount float64 `json:"price_amount" gorm:"type:decimal(10,6);not null;default:0"`
	Currency    string  `json:"currency" gorm:"type:varchar(8);not null;default:'USD'"`

	DurationUnit  string `json:"duration_unit" gorm:"type:varchar(16);not null;default:'month'"`
	DurationValue int    `json:"duration_value" gorm:"type:int;not null;default:1"`
	CustomSeconds int64  `json:"custom_seconds" gorm:"type:bigint;not null;default:0"`

	Enabled   bool `json:"enabled" gorm:"default:true"`
	SortOrder int  `json:"sort_order" gorm:"type:int;default:0"`

	AllowBalancePay *bool `json:"allow_balance_pay"`

	// Allow falling back to wallet balance after subscription quota is exhausted (empty = true)
	AllowWalletOverflow *bool `json:"allow_wallet_overflow"`

	StripePriceId         string `json:"stripe_price_id" gorm:"type:varchar(128);default:''"`
	CreemProductId        string `json:"creem_product_id" gorm:"type:varchar(128);default:''"`
	WaffoPancakeProductId string `json:"waffo_pancake_product_id" gorm:"type:varchar(128);default:''"`

	// Max purchases per user (0 = unlimited)
	MaxPurchasePerUser int `json:"max_purchase_per_user" gorm:"type:int;default:0"`

	// Upgrade user group after purchase (empty = no change)
	UpgradeGroup string `json:"upgrade_group" gorm:"type:varchar(64);default:''"`

	// Downgrade user group on expiry (empty = revert to the group held before purchase)
	DowngradeGroup string `json:"downgrade_group" gorm:"type:varchar(64);default:''"`

	// Total quota (amount in quota units, 0 = unlimited)
	TotalAmount int64 `json:"total_amount" gorm:"type:bigint;not null;default:0"`

	// Quota reset period for plan
	QuotaResetPeriod        string `json:"quota_reset_period" gorm:"type:varchar(16);default:'never'"`
	QuotaResetCustomSeconds int64  `json:"quota_reset_custom_seconds" gorm:"type:bigint;default:0"`

	CreatedAt int64          `json:"created_at" gorm:"bigint"`
	UpdatedAt int64          `json:"updated_at" gorm:"bigint"`
	DeletedAt gorm.DeletedAt `json:"-"`
}

func (p *SubscriptionPlan) BeforeCreate(tx *gorm.DB) error {
	now := common.GetTimestamp()
	p.CreatedAt = now
	p.UpdatedAt = now
	return nil
}

func (p *SubscriptionPlan) BeforeUpdate(tx *gorm.DB) error {
	p.UpdatedAt = common.GetTimestamp()
	return nil
}

func (p *SubscriptionPlan) NormalizeDefaults() {
	if p.AllowBalancePay == nil {
		p.AllowBalancePay = common.GetPointer(true)
	}
	if p.AllowWalletOverflow == nil {
		p.AllowWalletOverflow = common.GetPointer(true)
	}
}

// Subscription order (payment -> webhook -> create UserSubscription)
type SubscriptionOrder struct {
	Id     int     `json:"id"`
	UserId int     `json:"user_id" gorm:"index"`
	PlanId int     `json:"plan_id" gorm:"index"`
	Money  float64 `json:"money"`

	TradeNo         string `json:"trade_no" gorm:"unique;type:varchar(255);index"`
	PaymentMethod   string `json:"payment_method" gorm:"type:varchar(50)"`
	PaymentProvider string `json:"payment_provider" gorm:"type:varchar(50);default:''"`
	Status          string `json:"status"`
	CreateTime      int64  `json:"create_time"`
	CompleteTime    int64  `json:"complete_time"`

	ProviderPayload string `json:"provider_payload" gorm:"type:text"`
}

// SubscriptionEpayRate uses the persisted rate even while option sync is
// pending on this node. Use the startup setting only when there is no Price row.
func SubscriptionEpayRate(db *gorm.DB) (float64, error) {
	var option Option
	result := db.Where(&Option{Key: "Price"}).Limit(1).Find(&option)
	if result.Error != nil {
		return 0, result.Error
	}
	if result.RowsAffected == 0 {
		common.OptionMapRWMutex.RLock()
		defer common.OptionMapRWMutex.RUnlock()
		return operation_setting.Price, nil
	}
	if option.Value == "" {
		return 0, nil
	}
	rate, err := strconv.ParseFloat(option.Value, 64)
	if err != nil {
		return 0, common.NewMessage("Invalid value for setting {{key}}", map[string]any{"key": "Price"})
	}
	return rate, nil
}

// EpayAmount converts the USD plan price to the gateway currency. The catalog,
// checkout and callback all round this amount with FormatPaymentAmount.
func (p *SubscriptionPlan) EpayAmount(rate float64) (float64, error) {
	if p.PriceAmount < 0.01 || math.IsNaN(p.PriceAmount) || math.IsInf(p.PriceAmount, 0) {
		return 0, common.NewMessage("Plan amount is too low")
	}
	if rate <= 0 || math.IsNaN(rate) || math.IsInf(rate, 0) {
		return 0, common.NewMessage("Payment amount is too low")
	}
	money := decimal.NewFromFloat(p.PriceAmount).Mul(decimal.NewFromFloat(rate)).InexactFloat64()
	if money < 0.01 || math.IsInf(money, 0) {
		return 0, common.NewMessage("Payment amount is too low")
	}
	return money, nil
}

func (o *SubscriptionOrder) insertTx(tx *gorm.DB) error {
	result := tx.Create(o)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return common.NewMessage("Failed to create order")
	}
	return nil
}

// CreatePending reserves the order against a single committed plan. Hold the
// plan lock through the insert, then let the caller contact the provider using
// the same plan. A payment callback can still settle after later plan edits.
func (o *SubscriptionOrder) CreatePending(expectedPrice *float64, expectedMoney *string) (*SubscriptionPlan, error) {
	var plan *SubscriptionPlan
	err := DB.Transaction(func(tx *gorm.DB) error {
		var err error
		plan, err = subscriptionPlanForPurchaseTx(tx, o.PlanId, expectedPrice)
		if err != nil {
			return err
		}
		o.Money = plan.PriceAmount
		switch o.PaymentProvider {
		case PaymentProviderEpay:
			rate, err := SubscriptionEpayRate(lockForUpdate(tx))
			if err != nil {
				return err
			}
			o.Money, err = plan.EpayAmount(rate)
			if err != nil {
				if expectedMoney != nil {
					return ErrSubscriptionPriceChanged
				}
				return err
			}
			if expectedMoney != nil && *expectedMoney != FormatPaymentAmount(PaymentProviderEpay, o.Money) {
				return ErrSubscriptionPriceChanged
			}
		case PaymentProviderStripe:
			if strings.TrimSpace(plan.StripePriceId) == "" {
				return common.NewMessage("StripePriceId is not configured for this plan")
			}
		case PaymentProviderCreem:
			if strings.TrimSpace(plan.CreemProductId) == "" {
				return common.NewMessage("CreemProductId is not configured for this plan")
			}
		case PaymentProviderWaffoPancake:
			if strings.TrimSpace(plan.WaffoPancakeProductId) == "" {
				return common.NewMessage("WaffoPancakeProductId is not configured for this plan")
			}
		default:
			return common.NewMessage("Unsupported payment channel")
		}
		if plan.MaxPurchasePerUser > 0 {
			count, err := countUserSubscriptionsByPlanTx(tx, o.UserId, plan.Id)
			if err != nil {
				return err
			}
			if count >= int64(plan.MaxPurchasePerUser) {
				return common.NewMessage("Purchase limit for this plan has been reached")
			}
		}
		o.Status = common.TopUpStatusPending
		o.CreateTime = common.GetTimestamp()
		return o.insertTx(tx)
	})
	if err != nil {
		return nil, err
	}
	return plan, nil
}

// PlanForPaymentVerification bypasses the display cache when an older
// checkout has no order binding and its product must match the plan.
// Disabled plans remain valid for settling existing orders.
func (o *SubscriptionOrder) PlanForPaymentVerification() (*SubscriptionPlan, error) {
	// A repeated callback can arrive after the plan left the catalog.
	// Only the existing order may resolve the original payment product.
	return getSubscriptionPlanByIdTx(DB.Unscoped(), o.PlanId)
}

func GetSubscriptionOrderByTradeNo(tradeNo string) *SubscriptionOrder {
	order, _ := FindSubscriptionOrderByTradeNo(tradeNo)
	return order
}

// FindSubscriptionOrderByTradeNo returns the subscription order tradeNo, or nil with a nil error when
// there is none. A database error is returned, so a payment callback can be retried instead of being
// dropped as if the order did not exist.
func FindSubscriptionOrderByTradeNo(tradeNo string) (*SubscriptionOrder, error) {
	if tradeNo == "" {
		return nil, nil
	}
	var order SubscriptionOrder
	if err := DB.Where("trade_no = ?", tradeNo).First(&order).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		}
		return nil, err
	}
	return &order, nil
}

// User subscription instance
type UserSubscription struct {
	Id     int `json:"id"`
	UserId int `json:"user_id" gorm:"index;index:idx_user_sub_active,priority:1"`
	PlanId int `json:"plan_id" gorm:"index"`

	AmountTotal int64 `json:"amount_total" gorm:"type:bigint;not null;default:0"`
	AmountUsed  int64 `json:"amount_used" gorm:"type:bigint;not null;default:0"`

	StartTime int64  `json:"start_time" gorm:"bigint"`
	EndTime   int64  `json:"end_time" gorm:"bigint;index;index:idx_user_sub_active,priority:3"`
	Status    string `json:"status" gorm:"type:varchar(32);index;index:idx_user_sub_active,priority:2"` // active/expired/cancelled

	Source string `json:"source" gorm:"type:varchar(32);default:'order'"` // order/admin

	LastResetTime int64 `json:"last_reset_time" gorm:"type:bigint;default:0"`
	NextResetTime int64 `json:"next_reset_time" gorm:"type:bigint;default:0;index"`
	// QuotaPeriod counts the quota periods started since the subscription
	// began, by scheduled or administrator resets. A pre-consume record keeps
	// the period it reserved in, so a refund after a reset does not credit
	// the new period with quota the reset already cleared.
	QuotaPeriod int64 `json:"-" gorm:"type:bigint;not null;default:0"`

	UpgradeGroup  string `json:"upgrade_group" gorm:"type:varchar(64);default:''"`
	PrevUserGroup string `json:"prev_user_group" gorm:"type:varchar(64);default:''"`

	// Downgrade target group on expiry (snapshot from plan; empty = revert to PrevUserGroup)
	DowngradeGroup string `json:"downgrade_group" gorm:"type:varchar(64);default:''"`

	// Whether wallet fallback is allowed after this subscription's quota is exhausted (snapshot from plan)
	AllowWalletOverflow bool `json:"allow_wallet_overflow"`

	CreatedAt int64 `json:"created_at" gorm:"bigint"`
	UpdatedAt int64 `json:"updated_at" gorm:"bigint"`
}

func (s *UserSubscription) BeforeCreate(tx *gorm.DB) error {
	now := common.GetTimestamp()
	s.CreatedAt = now
	s.UpdatedAt = now
	return nil
}

func (s *UserSubscription) BeforeUpdate(tx *gorm.DB) error {
	s.UpdatedAt = common.GetTimestamp()
	return nil
}

// startQuotaPeriods clears the usage of a finished quota period once the given number of period
// boundaries has passed. Overuse that settlement recorded past AmountTotal is not forgiven: each
// passed boundary's allowance pays it off, and what is left counts against the new period.
func (s *UserSubscription) startQuotaPeriods(periods int64) {
	s.QuotaPeriod += periods
	if s.AmountTotal <= 0 || s.AmountUsed <= 0 {
		s.AmountUsed = 0
		return
	}
	spanned := s.AmountUsed / s.AmountTotal
	if s.AmountUsed%s.AmountTotal != 0 {
		spanned++
	}
	if periods >= spanned {
		s.AmountUsed = 0
		return
	}
	s.AmountUsed -= periods * s.AmountTotal
}

type SubscriptionSummary struct {
	Subscription *UserSubscription `json:"subscription"`
}

type SubscriptionResetResult struct {
	PlanId           int  `json:"plan_id"`
	MatchedCount     int  `json:"matched_count"`
	ResetCount       int  `json:"reset_count"`
	UserCount        int  `json:"user_count"`
	AdvanceResetTime bool `json:"advance_reset_time"`
	// SkippedCount counts the active subscriptions a plan-wide reset left alone
	// because the operator may not manage their owners.
	SkippedCount    int    `json:"skipped_count"`
	PlanTitle       string `json:"-"`
	AffectedUserIds []int  `json:"-"`
}

// ValidateDuration checks the same expiry calculation used when issuing a subscription.
func (plan *SubscriptionPlan) ValidateDuration() error {
	_, err := calcPlanEndTime(time.Now(), plan)
	return err
}

func calcPlanEndTime(start time.Time, plan *SubscriptionPlan) (int64, error) {
	if plan == nil {
		return 0, errors.New("plan is nil")
	}
	if plan.DurationValue <= 0 && plan.DurationUnit != SubscriptionDurationCustom {
		return 0, errors.New("duration_value must be > 0")
	}
	// Keep expiry representable as a four-digit calendar year. Work in
	// Unix seconds: time.Duration overflows at about 292 years.
	const maxUnix = 253402300799 // 9999-12-31 23:59:59 UTC
	var end int64
	switch plan.DurationUnit {
	case SubscriptionDurationYear, SubscriptionDurationMonth:
		if plan.DurationValue > 9999*12 {
			return 0, errors.New("subscription expiry out of range")
		}
		months := plan.DurationValue
		if plan.DurationUnit == SubscriptionDurationYear {
			months *= 12
		}
		// AddDate normalizes February 31 into March. Move back to the
		// last day of the intended month when the original day is absent.
		expiry := start.AddDate(0, months, 0)
		if expiry.Day() < start.Day() {
			expiry = expiry.AddDate(0, 0, -expiry.Day())
		}
		end = expiry.Unix()
	case SubscriptionDurationDay, SubscriptionDurationHour:
		unit := int64(3600)
		if plan.DurationUnit == SubscriptionDurationDay {
			unit *= 24
		}
		if int64(plan.DurationValue) > maxUnix/unit {
			return 0, errors.New("subscription expiry out of range")
		}
		end = start.Unix() + int64(plan.DurationValue)*unit
	case SubscriptionDurationCustom:
		if plan.CustomSeconds <= 0 {
			return 0, errors.New("custom_seconds must be > 0")
		}
		end = start.Unix() + plan.CustomSeconds
	default:
		return 0, fmt.Errorf("invalid duration_unit: %s", plan.DurationUnit)
	}
	if end <= start.Unix() || end > maxUnix {
		return 0, errors.New("subscription expiry out of range")
	}
	return end, nil
}

func NormalizeResetPeriod(period string) string {
	switch strings.TrimSpace(period) {
	case SubscriptionResetDaily, SubscriptionResetWeekly, SubscriptionResetMonthly, SubscriptionResetCustom:
		return strings.TrimSpace(period)
	default:
		return SubscriptionResetNever
	}
}

func calcNextResetTime(base time.Time, plan *SubscriptionPlan, endUnix int64) int64 {
	if plan == nil {
		return 0
	}
	period := NormalizeResetPeriod(plan.QuotaResetPeriod)
	if period == SubscriptionResetNever {
		return 0
	}
	var next time.Time
	switch period {
	case SubscriptionResetDaily:
		next = time.Date(base.Year(), base.Month(), base.Day(), 0, 0, 0, 0, base.Location()).
			AddDate(0, 0, 1)
	case SubscriptionResetWeekly:
		// Align to next Monday 00:00
		weekday := int(base.Weekday()) // Sunday=0
		// Convert to Monday=1..Sunday=7
		if weekday == 0 {
			weekday = 7
		}
		daysUntil := 8 - weekday
		next = time.Date(base.Year(), base.Month(), base.Day(), 0, 0, 0, 0, base.Location()).
			AddDate(0, 0, daysUntil)
	case SubscriptionResetMonthly:
		// Align to first day of next month 00:00
		next = time.Date(base.Year(), base.Month(), 1, 0, 0, 0, 0, base.Location()).
			AddDate(0, 1, 0)
	case SubscriptionResetCustom:
		if plan.QuotaResetCustomSeconds <= 0 {
			return 0
		}
		nextUnix := base.Unix() + plan.QuotaResetCustomSeconds
		if nextUnix <= base.Unix() {
			return 0
		}
		next = time.Unix(nextUnix, 0)
	default:
		return 0
	}
	// A period can start only while the subscription is active.
	if endUnix > 0 && next.Unix() >= endUnix {
		return 0
	}
	return next.Unix()
}

type AdminSubscriptionPlan struct {
	Plan             SubscriptionPlan `gorm:"embedded" json:"plan"`
	HasSubscriptions bool             `json:"has_subscriptions"`
	HasOpenOrders    bool             `json:"has_open_orders"`
}

// Read both conditions in a single snapshot. Completion of a pending order
// replaces one blocker with the other in the same transaction.
func adminSubscriptionPlans(db *gorm.DB) *gorm.DB {
	planID := clause.Column{Table: db.NamingStrategy.TableName("SubscriptionPlan"), Name: "id"}
	subscriptions := db.Model(&UserSubscription{}).Select("1").Where("plan_id = ?", planID)
	// Match the exact terminal states accepted by the payment handlers even
	// when the MySQL column has a case-insensitive collation.
	unresolved := "status IS NULL OR status NOT IN ?"
	if common.UsingMainDatabase(common.DatabaseTypeMySQL) {
		unresolved = "status IS NULL OR CAST(status AS BINARY) NOT IN ?"
	}
	openOrders := db.Model(&SubscriptionOrder{}).Select("1").Where("plan_id = ?", planID).
		Where(unresolved, []string{common.TopUpStatusSuccess, common.TopUpStatusExpired, common.TopUpStatusFailed})
	return db.Model(&SubscriptionPlan{}).Select("*, EXISTS (?) AS has_subscriptions, EXISTS (?) AS has_open_orders", subscriptions, openOrders)
}

func ListAdminSubscriptionPlans() ([]AdminSubscriptionPlan, error) {
	var plans []AdminSubscriptionPlan
	err := adminSubscriptionPlans(DB).Order("sort_order desc, id desc").Find(&plans).Error
	for i := range plans {
		plans[i].Plan.NormalizeDefaults()
	}
	return plans, err
}

// UpdateSubscriptionPlan detects stale editor requests after a plan was deleted.
// MySQL also reports zero changed rows for an existing, unmodified plan.
func UpdateSubscriptionPlan(tx *gorm.DB, id int, updates map[string]any) error {
	result := tx.Model(&SubscriptionPlan{}).Where("id = ?", id).Updates(updates)
	if result.Error != nil || result.RowsAffected > 0 {
		return result.Error
	}
	err := lockForUpdate(tx).Select("id").First(&SubscriptionPlan{}, id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return ErrSubscriptionPlanNotFound
	}
	return err
}

func DeleteSubscriptionPlan(id int) error {
	if id <= 0 {
		return common.NewMessage("Invalid ID")
	}
	opts := &sql.TxOptions{}
	// PostgreSQL must see references committed while the UPDATE waited.
	// InnoDB takes the first consistent read after that write. Reject dirty
	// reads while retaining compatibility with statement-based binlogs.
	if common.UsingMainDatabase(common.DatabaseTypePostgreSQL) {
		opts.Isolation = sql.LevelReadCommitted
	} else if common.UsingMainDatabase(common.DatabaseTypeMySQL) {
		opts.Isolation = sql.LevelRepeatableRead
	}
	err := DB.Transaction(func(tx *gorm.DB) error {
		// Take the writer lock before checking references. Grants and checkouts
		// lock the same plan. Preserve its ID and original terms for order history.
		deleted := tx.Model(&SubscriptionPlan{}).Where("id = ?", id).
			Updates(map[string]any{"enabled": false, "deleted_at": time.Now()})
		if deleted.Error != nil {
			return deleted.Error
		}
		if deleted.RowsAffected == 0 {
			return ErrSubscriptionPlanNotFound
		}
		var plan AdminSubscriptionPlan
		if err := adminSubscriptionPlans(tx).Unscoped().Take(&plan, id).Error; err != nil {
			return err
		}
		if plan.HasSubscriptions || plan.HasOpenOrders {
			return ErrSubscriptionPlanInUse
		}
		return nil
	}, opts)
	if err == nil {
		InvalidateSubscriptionPlanCache(id)
	}
	return err
}

func GetSubscriptionPlanById(id int) (*SubscriptionPlan, error) {
	return getSubscriptionPlanByIdTx(nil, id)
}

// getSubscriptionPlanByIdTx reads a plan inside tx from the database itself.
// Purchases and order completions decide on the plan's price, quota, limits
// and enabled state; another node's cached copy can lag an administrator's
// change until the cache syncs. Without tx the cache serves the read.
func getSubscriptionPlanByIdTx(tx *gorm.DB, id int) (*SubscriptionPlan, error) {
	if id <= 0 {
		return nil, errors.New("invalid plan id")
	}
	var plan SubscriptionPlan
	if tx != nil {
		if err := tx.Where("id = ?", id).First(&plan).Error; err != nil {
			return nil, err
		}
		plan.NormalizeDefaults()
		return &plan, nil
	}
	key := subscriptionPlanCacheKey(id)
	if key != "" {
		if cached, found, err := getSubscriptionPlanCache().Get(key); err == nil && found {
			cached.NormalizeDefaults()
			return &cached, nil
		}
	}
	if err := DB.Where("id = ?", id).First(&plan).Error; err != nil {
		return nil, err
	}
	plan.NormalizeDefaults()
	_ = getSubscriptionPlanCache().SetWithTTL(key, plan, subscriptionPlanCacheTTL())
	return &plan, nil
}

// A quote is optional for older clients. It can only reject a purchase,
// never supply the price charged to the buyer.
func subscriptionPlanForPurchaseTx(tx *gorm.DB, id int, expectedPrice *float64) (*SubscriptionPlan, error) {
	plan, err := getSubscriptionPlanByIdTx(lockForUpdate(tx), id)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		// A checkout opened before removal must refresh its plan list.
		return nil, ErrSubscriptionPlanDisabled
	}
	if err != nil {
		return nil, err
	}
	if !plan.Enabled {
		return nil, ErrSubscriptionPlanDisabled
	}
	if expectedPrice != nil && *expectedPrice != plan.PriceAmount {
		return nil, ErrSubscriptionPriceChanged
	}
	if plan.PriceAmount < 0 {
		return nil, common.NewMessage("Price cannot be negative")
	}
	if math.IsNaN(plan.PriceAmount) || math.IsInf(plan.PriceAmount, 0) || plan.ValidateDuration() != nil {
		return nil, common.NewMessage("Invalid parameters")
	}
	return plan, nil
}

func countUserSubscriptionsByPlanTx(tx *gorm.DB, userId int, planId int) (int64, error) {
	if userId <= 0 || planId <= 0 {
		return 0, errors.New("invalid userId or planId")
	}
	var count int64
	if err := tx.Model(&UserSubscription{}).
		Where("user_id = ? AND plan_id = ?", userId, planId).
		Count(&count).Error; err != nil {
		return 0, err
	}
	return count, nil
}

func getUserGroupByIdTx(tx *gorm.DB, userId int) (string, error) {
	if userId <= 0 {
		return "", errors.New("invalid userId")
	}
	if tx == nil {
		tx = DB
	}
	var group string
	if err := lockForUpdate(tx).Model(&User{}).Where("id = ?", userId).Select(commonGroupCol).Find(&group).Error; err != nil {
		return "", err
	}
	return group, nil
}

func downgradeUserGroupForSubscriptionTx(tx *gorm.DB, sub *UserSubscription, now int64) (string, error) {
	if tx == nil || sub == nil {
		return "", errors.New("invalid downgrade args")
	}
	downgradeGroup := strings.TrimSpace(sub.DowngradeGroup)
	upgradeGroup := strings.TrimSpace(sub.UpgradeGroup)
	// Nothing to do if neither an explicit downgrade target nor an upgrade snapshot exists.
	if downgradeGroup == "" && upgradeGroup == "" {
		return "", nil
	}
	currentGroup, err := getUserGroupByIdTx(tx, sub.UserId)
	if err != nil {
		return "", err
	}
	// If another active upgraded subscription exists, keep the current group.
	var activeSub UserSubscription
	activeQuery := tx.Where("user_id = ? AND status = ? AND end_time > ? AND id <> ? AND upgrade_group <> ''",
		sub.UserId, "active", now, sub.Id).
		Order("end_time desc, id desc").
		Limit(1).
		Find(&activeSub)
	if activeQuery.Error == nil && activeQuery.RowsAffected > 0 {
		return "", nil
	}
	// Determine the downgrade target: an explicit downgrade group takes precedence,
	// otherwise revert to the group held before purchase (legacy behavior).
	target := downgradeGroup
	if target == "" {
		// Legacy behavior: only revert when the subscription actually elevated the user.
		if currentGroup != upgradeGroup {
			return "", nil
		}
		target = strings.TrimSpace(sub.PrevUserGroup)
	}
	if target == "" || target == currentGroup {
		return "", nil
	}
	if err := tx.Model(&User{}).Where("id = ?", sub.UserId).
		Update("group", target).Error; err != nil {
		return "", err
	}
	return target, nil
}

// subscriptionSourceOrder marks a subscription bought through a payment
// gateway order, which the user has already paid when it is created.
const subscriptionSourceOrder = "order"

func CreateUserSubscriptionFromPlanTx(tx *gorm.DB, userId int, plan *SubscriptionPlan, source string) (*UserSubscription, error) {
	if tx == nil {
		return nil, errors.New("tx is nil")
	}
	if plan == nil || plan.Id == 0 {
		return nil, errors.New("invalid plan")
	}
	if userId <= 0 {
		return nil, errors.New("invalid user id")
	}
	if plan.MaxPurchasePerUser > 0 {
		count, err := countUserSubscriptionsByPlanTx(tx, userId, plan.Id)
		if err != nil {
			return nil, err
		}
		if count >= int64(plan.MaxPurchasePerUser) {
			// The gateways check the limit before payment. Orders started
			// together can all pass that check and all be paid; refusing one
			// here would keep the payment and give nothing for it, so a paid
			// order still completes and the excess is logged for review.
			if source != subscriptionSourceOrder {
				return nil, common.NewMessage("Purchase limit for this plan has been reached")
			}
			common.SysLog(common.LogText("paid subscription order exceeds the purchase limit: user_id=%d plan_id=%d limit=%d existing=%d", userId, plan.Id, plan.MaxPurchasePerUser, count))
		}
	}
	nowUnix := getDBTimestamp(tx)
	now := time.Unix(nowUnix, 0)
	endUnix, err := calcPlanEndTime(now, plan)
	if err != nil {
		return nil, err
	}
	resetBase := now
	nextReset := calcNextResetTime(resetBase, plan, endUnix)
	lastReset := int64(0)
	if nextReset > 0 {
		lastReset = now.Unix()
	}
	upgradeGroup := strings.TrimSpace(plan.UpgradeGroup)
	prevGroup := ""
	if upgradeGroup != "" {
		currentGroup, err := getUserGroupByIdTx(tx, userId)
		if err != nil {
			return nil, err
		}
		if currentGroup != upgradeGroup {
			prevGroup = currentGroup
			if err := tx.Model(&User{}).Where("id = ?", userId).
				Update("group", upgradeGroup).Error; err != nil {
				return nil, err
			}
		}
	}
	allowWalletOverflow := true
	if plan.AllowWalletOverflow != nil {
		allowWalletOverflow = *plan.AllowWalletOverflow
	}
	sub := &UserSubscription{
		UserId:              userId,
		PlanId:              plan.Id,
		AmountTotal:         plan.TotalAmount,
		AmountUsed:          0,
		StartTime:           now.Unix(),
		EndTime:             endUnix,
		Status:              "active",
		Source:              source,
		LastResetTime:       lastReset,
		NextResetTime:       nextReset,
		UpgradeGroup:        upgradeGroup,
		PrevUserGroup:       prevGroup,
		DowngradeGroup:      strings.TrimSpace(plan.DowngradeGroup),
		AllowWalletOverflow: allowWalletOverflow,
		CreatedAt:           common.GetTimestamp(),
		UpdatedAt:           common.GetTimestamp(),
	}
	if err := tx.Create(sub).Error; err != nil {
		return nil, err
	}
	return sub, nil
}

func refreshSubscriptionUserGroupCache(userId int, operation string) {
	if err := RefreshUserGroupCache(userId); err != nil {
		common.SysError(common.LogText("failed to refresh user group cache after %s for user %d: %v", operation, userId, err))
	}
}

// Complete a subscription order (idempotent). Creates a UserSubscription snapshot from the plan.
// expectedPaymentProvider guards against cross-gateway callback attacks (empty skips the check).
// actualPaymentMethod updates the order's PaymentMethod to reflect the real payment type used (empty skips update).
func CompleteSubscriptionOrder(tradeNo string, providerPayload string, expectedPaymentProvider string, actualPaymentMethod string) error {
	if tradeNo == "" {
		return errors.New("tradeNo is empty")
	}
	refCol := "`trade_no`"
	if common.UsingMainDatabase(common.DatabaseTypePostgreSQL) {
		refCol = `"trade_no"`
	}
	var logUserId int
	var logPlanTitle string
	var logMoney string
	var logPaymentMethod string
	var upgradeGroup string
	err := DB.Transaction(func(tx *gorm.DB) error {
		var order SubscriptionOrder
		if err := lockForUpdate(tx).Where(refCol+" = ?", tradeNo).First(&order).Error; err != nil {
			// Only a missing order is "not found": callers then look for a top-up order, and a
			// database error must reach them so the payment callback is retried, not dropped.
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrSubscriptionOrderNotFound
			}
			return err
		}
		if expectedPaymentProvider != "" && order.PaymentProvider != expectedPaymentProvider {
			return ErrPaymentMethodMismatch
		}
		if order.Status == common.TopUpStatusSuccess {
			return nil
		}
		if order.Status != common.TopUpStatusPending {
			return ErrSubscriptionOrderStatusInvalid
		}
		plan, err := getSubscriptionPlanByIdTx(tx, order.PlanId)
		if err != nil {
			return err
		}
		// An already purchased order may complete after the plan is disabled or
		// past its purchase limit. Lock the user row so concurrent orders by the
		// same user create their subscriptions serially, even across instances.
		var userRow User
		if err := lockForUpdate(tx).Select("id").Where("id = ?", order.UserId).First(&userRow).Error; err != nil {
			return err
		}
		subscription, err := CreateUserSubscriptionFromPlanTx(tx, order.UserId, plan, subscriptionSourceOrder)
		if err != nil {
			return err
		}
		if subscription.PrevUserGroup != "" {
			upgradeGroup = strings.TrimSpace(subscription.UpgradeGroup)
		}
		if providerPayload != "" {
			order.ProviderPayload = providerPayload
		}
		if err := upsertSubscriptionTopUpTx(tx, &order); err != nil {
			return err
		}
		order.Status = common.TopUpStatusSuccess
		order.CompleteTime = common.GetTimestamp()
		if actualPaymentMethod != "" && order.PaymentMethod != actualPaymentMethod {
			order.PaymentMethod = actualPaymentMethod
		}
		if err := tx.Save(&order).Error; err != nil {
			return err
		}
		logUserId = order.UserId
		logPlanTitle = plan.Title
		logMoney = FormatPaymentAmount(order.PaymentProvider, order.Money)
		logPaymentMethod = order.PaymentMethod
		return nil
	})
	if err != nil {
		return err
	}
	if upgradeGroup != "" && logUserId > 0 {
		refreshSubscriptionUserGroupCache(logUserId, common.LogText("subscription payment completion"))
	}
	if logUserId > 0 {
		RecordLog(logUserId, LogTypeTopup, common.NewMessage("Subscription purchased, plan: {{plan}}, payment amount: {{amount}}, payment method: {{method}}", map[string]any{
			"plan":   logPlanTitle,
			"amount": logMoney,
			"method": logPaymentMethod,
		}))
	}
	return nil
}

func upsertSubscriptionTopUpTx(tx *gorm.DB, order *SubscriptionOrder) error {
	if tx == nil || order == nil {
		return errors.New("invalid subscription order")
	}
	now := common.GetTimestamp()
	var topup TopUp
	err := tx.Where("trade_no = ?", order.TradeNo).First(&topup).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		topup = TopUp{UserId: order.UserId, TradeNo: order.TradeNo}
	} else if err != nil {
		return err
	}
	topup.Money = order.Money
	switch order.PaymentProvider {
	case PaymentProviderStripe:
		var receipt struct {
			Total    string `json:"amount_total"`
			Currency string `json:"currency"`
		}
		if common.UnmarshalJsonStr(order.ProviderPayload, &receipt) == nil {
			topup.setStripePayment(receipt.Total, receipt.Currency)
		}
	case PaymentProviderCreem, PaymentProviderWaffoPancake:
		topup.PaymentCurrency = "USD"
	}
	if topup.PaymentMethod == "" {
		topup.PaymentMethod = order.PaymentMethod
	} else if topup.PaymentMethod != order.PaymentMethod {
		return ErrPaymentMethodMismatch
	}
	if topup.CreateTime == 0 {
		topup.CreateTime = order.CreateTime
	}
	topup.CompleteTime = now
	topup.Status = common.TopUpStatusSuccess
	if topup.Id == 0 {
		return tx.Create(&topup).Error
	}
	return tx.Save(&topup).Error
}

func ExpireSubscriptionOrder(tradeNo string, expectedPaymentProvider string) error {
	return ClosePendingSubscriptionOrder(tradeNo, expectedPaymentProvider, common.TopUpStatusExpired)
}

// ClosePendingSubscriptionOrder ends an unpaid order without changing an already settled order.
func ClosePendingSubscriptionOrder(tradeNo, expectedPaymentProvider, targetStatus string) error {
	if targetStatus != common.TopUpStatusExpired && targetStatus != common.TopUpStatusFailed {
		return ErrSubscriptionOrderStatusInvalid
	}
	if tradeNo == "" {
		return errors.New("tradeNo is empty")
	}
	refCol := "`trade_no`"
	if common.UsingMainDatabase(common.DatabaseTypePostgreSQL) {
		refCol = `"trade_no"`
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		var order SubscriptionOrder
		if err := lockForUpdate(tx).Where(refCol+" = ?", tradeNo).First(&order).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrSubscriptionOrderNotFound
			}
			return err
		}
		if expectedPaymentProvider != "" && order.PaymentProvider != expectedPaymentProvider {
			return ErrPaymentMethodMismatch
		}
		if order.Status != common.TopUpStatusPending {
			return nil
		}
		order.Status = targetStatus
		order.CompleteTime = common.GetTimestamp()
		return tx.Save(&order).Error
	})
}

// Admin bind (no payment). Creates a UserSubscription from a plan.
func AdminBindSubscription(userId int, planId int, sourceNote string) (*common.Message, error) {
	if userId <= 0 || planId <= 0 {
		return nil, errors.New("invalid userId or planId")
	}
	var upgradeGroup string
	err := DB.Transaction(func(tx *gorm.DB) error {
		// An admin can grant a disabled plan, but must grant its current terms.
		plan, err := getSubscriptionPlanByIdTx(lockForUpdate(tx), planId)
		if err != nil {
			return err
		}
		// As in CompleteSubscriptionOrder, lock the user row before checking the purchase limit.
		var userRow User
		if err := lockForUpdate(tx).Select("id").Where("id = ?", userId).First(&userRow).Error; err != nil {
			return err
		}
		subscription, err := CreateUserSubscriptionFromPlanTx(tx, userId, plan, "admin")
		if err == nil && subscription.PrevUserGroup != "" {
			upgradeGroup = subscription.UpgradeGroup
		}
		return err
	})
	if err != nil {
		return nil, err
	}
	if upgradeGroup != "" {
		refreshSubscriptionUserGroupCache(userId, common.LogText("admin subscription creation"))
		return common.NewMessage("User group will be upgraded to {{group}}", map[string]any{"group": upgradeGroup}), nil
	}
	return nil, nil
}

func calcSubscriptionBalanceQuota(priceAmount float64) (int, error) {
	if priceAmount <= 0 {
		return 0, nil
	}
	if common.QuotaPerUnit <= 0 {
		return 0, common.NewMessage("Quota unit is misconfigured")
	}
	quota := decimal.NewFromFloat(priceAmount).
		Mul(decimal.NewFromFloat(common.QuotaPerUnit)).
		Ceil()
	return common.WalletQuotaFromDecimalStrict(quota)
}

// PurchaseSubscriptionWithBalance creates a subscription by deducting the user's wallet quota.
func PurchaseSubscriptionWithBalance(userId int, planId int, expectedPrice *float64) error {
	if userId <= 0 || planId <= 0 {
		return errors.New("invalid userId or planId")
	}

	var logPlanTitle string
	var logMoney float64
	var chargedQuota int
	var upgradeGroup string
	err := DB.Transaction(func(tx *gorm.DB) error {
		plan, err := subscriptionPlanForPurchaseTx(tx, planId, expectedPrice)
		if err != nil {
			return err
		}
		if plan.AllowBalancePay != nil && !*plan.AllowBalancePay {
			return common.NewMessage("This plan does not allow balance redemption")
		}

		requiredQuota, err := calcSubscriptionBalanceQuota(plan.PriceAmount)
		if err != nil {
			return err
		}

		var user User
		if err := lockForUpdate(tx).Where("id = ?", userId).First(&user).Error; err != nil {
			return err
		}
		if requiredQuota > 0 && user.Quota < requiredQuota {
			return common.NewMessage("Insufficient balance")
		}
		if requiredQuota > 0 {
			if err := tx.Model(&User{}).Where("id = ?", userId).
				Update("quota", gorm.Expr("quota - ?", requiredQuota)).Error; err != nil {
				return err
			}
		}

		subscription, err := CreateUserSubscriptionFromPlanTx(tx, userId, plan, PaymentMethodBalance)
		if err != nil {
			return err
		}

		now := common.GetTimestamp()
		tradeNo := fmt.Sprintf("SUBBALUSR%dNO%s%d", userId, common.GetRandomString(6), time.Now().UnixNano())
		order := &SubscriptionOrder{
			UserId:          userId,
			PlanId:          plan.Id,
			Money:           plan.PriceAmount,
			TradeNo:         tradeNo,
			PaymentMethod:   PaymentMethodBalance,
			PaymentProvider: PaymentProviderBalance,
			Status:          common.TopUpStatusSuccess,
			CreateTime:      now,
			CompleteTime:    now,
			ProviderPayload: fmt.Sprintf("charged_quota=%d", requiredQuota),
		}
		if err := order.insertTx(tx); err != nil {
			return err
		}

		logPlanTitle = plan.Title
		logMoney = plan.PriceAmount
		chargedQuota = requiredQuota
		if subscription.PrevUserGroup != "" {
			upgradeGroup = strings.TrimSpace(subscription.UpgradeGroup)
		}
		return nil
	})
	if err != nil {
		return err
	}

	if chargedQuota > 0 {
		invalidateCommittedUserQuota(userId)
	}
	if upgradeGroup != "" {
		refreshSubscriptionUserGroupCache(userId, common.LogText("subscription balance purchase"))
	}
	RecordLog(userId, LogTypeTopup, logger.QuotaMessage("Subscription purchased with balance, plan: {{plan}}, payment amount: {{amount}}, charged to the balance: {{charged}}", map[string]any{
		"plan":   logPlanTitle,
		"amount": fmt.Sprintf("%.2f", logMoney),
	}, map[string]int{"charged": chargedQuota}))
	return nil
}

// HasActiveUserSubscription returns whether the user has any active subscription.
// This is a lightweight existence check to avoid heavy pre-consume transactions.
func HasActiveUserSubscription(userId int) (bool, error) {
	if userId <= 0 {
		return false, errors.New("invalid userId")
	}
	now := common.GetTimestamp()
	var count int64
	if err := DB.Model(&UserSubscription{}).
		Where("user_id = ? AND status = ? AND end_time > ?", userId, "active", now).
		Count(&count).Error; err != nil {
		return false, err
	}
	return count > 0, nil
}

// UserActiveSubscriptionsAllowWalletOverflow returns whether wallet balance may be used
// after the user's subscription quota is exhausted. A single active subscription that
// disallows wallet overflow (allow_wallet_overflow = false) blocks the fallback.
func UserActiveSubscriptionsAllowWalletOverflow(userId int) (bool, error) {
	if userId <= 0 {
		return false, errors.New("invalid userId")
	}
	now := common.GetTimestamp()
	var strictCount int64
	if err := DB.Model(&UserSubscription{}).
		Where("user_id = ? AND status = ? AND end_time > ? AND allow_wallet_overflow = ?",
			userId, "active", now, false).
		Count(&strictCount).Error; err != nil {
		return false, err
	}
	return strictCount == 0, nil
}

// GetAllUserSubscriptions returns all subscriptions (active and expired) for a user.
// GetUserSubscriptionOwnerId returns the user that owns a user subscription.
func GetUserSubscriptionOwnerId(userSubscriptionId int) (int, error) {
	var sub UserSubscription
	if err := DB.Select("id", "user_id").Where("id = ?", userSubscriptionId).First(&sub).Error; err != nil {
		return 0, err
	}
	return sub.UserId, nil
}

func GetAllUserSubscriptions(userId int) ([]SubscriptionSummary, error) {
	if userId <= 0 {
		return nil, errors.New("invalid userId")
	}
	var subs []UserSubscription
	err := DB.Where("user_id = ?", userId).
		Order("end_time desc, id desc").
		Find(&subs).Error
	if err != nil {
		return nil, err
	}
	return buildSubscriptionSummaries(subs), nil
}

func buildSubscriptionSummaries(subs []UserSubscription) []SubscriptionSummary {
	if len(subs) == 0 {
		return []SubscriptionSummary{}
	}
	result := make([]SubscriptionSummary, 0, len(subs))
	for _, sub := range subs {
		subCopy := sub
		result = append(result, SubscriptionSummary{
			Subscription: &subCopy,
		})
	}
	return result
}

// lockUserSubscriptionWithOwnerTx locks the user row of ownerId and then the user subscription, the
// order purchases, order completion and expiry take them in: taking the user row while holding the
// subscription, as a group downgrade does, would deadlock with them. ownerId is read before the
// transaction (GetUserSubscriptionOwnerId), because a plain read inside it would fix a MySQL
// REPEATABLE READ snapshot before the wait, and later plain reads would miss a subscription bought
// meanwhile. It fails if the subscription no longer belongs to ownerId.
func lockUserSubscriptionWithOwnerTx(tx *gorm.DB, userSubscriptionId int, ownerId int) (UserSubscription, error) {
	var sub UserSubscription
	var userRow User
	if err := lockForUpdate(tx).Select("id").Where("id = ?", ownerId).Find(&userRow).Error; err != nil {
		return sub, err
	}
	if err := lockForUpdate(tx).Where("id = ?", userSubscriptionId).First(&sub).Error; err != nil {
		return sub, err
	}
	if sub.UserId != ownerId {
		return sub, errors.New("user subscription changed owner while it was being locked")
	}
	return sub, nil
}

// AdminInvalidateUserSubscription marks a user subscription as cancelled and ends it immediately.
func AdminInvalidateUserSubscription(userSubscriptionId int) (*common.Message, error) {
	if userSubscriptionId <= 0 {
		return nil, errors.New("invalid userSubscriptionId")
	}
	now := common.GetTimestamp()
	cacheGroup := ""
	downgradeGroup := ""
	var userId int
	ownerId, err := GetUserSubscriptionOwnerId(userSubscriptionId)
	if err != nil {
		return nil, err
	}
	err = DB.Transaction(func(tx *gorm.DB) error {
		sub, err := lockUserSubscriptionWithOwnerTx(tx, userSubscriptionId, ownerId)
		if err != nil {
			return err
		}
		userId = sub.UserId
		if err := tx.Model(&sub).Updates(map[string]any{
			"status":     "cancelled",
			"end_time":   now,
			"updated_at": now,
		}).Error; err != nil {
			return err
		}
		target, err := downgradeUserGroupForSubscriptionTx(tx, &sub, now)
		if err != nil {
			return err
		}
		if target != "" {
			cacheGroup = target
			downgradeGroup = target
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	if cacheGroup != "" && userId > 0 {
		refreshSubscriptionUserGroupCache(userId, common.LogText("admin subscription update"))
	}
	if downgradeGroup != "" {
		return common.NewMessage("User group will be reverted to {{group}}", map[string]any{"group": downgradeGroup}), nil
	}
	return nil, nil
}

// AdminDeleteUserSubscription hard-deletes a user subscription.
func AdminDeleteUserSubscription(userSubscriptionId int) (*common.Message, error) {
	if userSubscriptionId <= 0 {
		return nil, errors.New("invalid userSubscriptionId")
	}
	now := common.GetTimestamp()
	cacheGroup := ""
	downgradeGroup := ""
	var userId int
	ownerId, err := GetUserSubscriptionOwnerId(userSubscriptionId)
	if err != nil {
		return nil, err
	}
	err = DB.Transaction(func(tx *gorm.DB) error {
		sub, err := lockUserSubscriptionWithOwnerTx(tx, userSubscriptionId, ownerId)
		if err != nil {
			return err
		}
		userId = sub.UserId
		target, err := downgradeUserGroupForSubscriptionTx(tx, &sub, now)
		if err != nil {
			return err
		}
		if target != "" {
			cacheGroup = target
			downgradeGroup = target
		}
		if err := tx.Where("id = ?", userSubscriptionId).Delete(&UserSubscription{}).Error; err != nil {
			return err
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	if cacheGroup != "" && userId > 0 {
		refreshSubscriptionUserGroupCache(userId, common.LogText("admin subscription deletion"))
	}
	if downgradeGroup != "" {
		return common.NewMessage("User group will be reverted to {{group}}", map[string]any{"group": downgradeGroup}), nil
	}
	return nil, nil
}

func resetUserSubscriptionTx(tx *gorm.DB, sub *UserSubscription, plan *SubscriptionPlan, now int64, advanceResetTime bool) error {
	if tx == nil || sub == nil || plan == nil {
		return errors.New("invalid reset args")
	}
	sub.startQuotaPeriods(1)
	if advanceResetTime {
		nextReset := calcNextResetTime(time.Unix(now, 0), plan, sub.EndTime)
		sub.NextResetTime = nextReset
		if nextReset > 0 {
			sub.LastResetTime = now
		} else {
			sub.LastResetTime = 0
		}
	}
	return tx.Save(sub).Error
}

func buildSubscriptionResetResult(plan *SubscriptionPlan, subs []UserSubscription, advanceResetTime bool) *SubscriptionResetResult {
	userIds := make([]int, 0, len(subs))
	seenUsers := make(map[int]struct{}, len(subs))
	for _, sub := range subs {
		if _, ok := seenUsers[sub.UserId]; ok {
			continue
		}
		seenUsers[sub.UserId] = struct{}{}
		userIds = append(userIds, sub.UserId)
	}
	return &SubscriptionResetResult{
		PlanId:           plan.Id,
		MatchedCount:     len(subs),
		ResetCount:       len(subs),
		UserCount:        len(userIds),
		AdvanceResetTime: advanceResetTime,
		PlanTitle:        plan.Title,
		AffectedUserIds:  userIds,
	}
}

func adminResetUserSubscriptionsByPlanTx(tx *gorm.DB, userId int, plan *SubscriptionPlan, now int64, advanceResetTime bool) (*SubscriptionResetResult, error) {
	if tx == nil || plan == nil {
		return nil, errors.New("invalid reset args")
	}
	var subs []UserSubscription
	if err := lockForUpdate(tx).
		Where("user_id = ? AND plan_id = ? AND status = ? AND end_time > ?", userId, plan.Id, "active", now).
		Order("end_time asc, id asc").
		Find(&subs).Error; err != nil {
		return nil, err
	}
	if len(subs) == 0 {
		return nil, common.NewMessage("This user has no active subscription to this plan")
	}
	for i := range subs {
		if err := resetUserSubscriptionTx(tx, &subs[i], plan, now, advanceResetTime); err != nil {
			return nil, err
		}
	}
	return buildSubscriptionResetResult(plan, subs, advanceResetTime), nil
}

// SubscriptionResetOperator is the administrator a plan-wide reset acts for.
// Root manages every account; any other administrator manages only accounts of
// a lower role, never their own, as for other user management.
type SubscriptionResetOperator struct {
	UserId int
	Role   int
}

func adminResetPlanSubscriptionsTx(tx *gorm.DB, plan *SubscriptionPlan, operator SubscriptionResetOperator, now int64, advanceResetTime bool) (*SubscriptionResetResult, error) {
	if tx == nil || plan == nil {
		return nil, errors.New("invalid reset args")
	}
	active := func(query *gorm.DB) *gorm.DB {
		return query.Where("plan_id = ? AND status = ? AND end_time > ?", plan.Id, "active", now)
	}
	// The owner check is part of the locking query, so the rows it locks and
	// resets are exactly the ones the operator may manage. A locking read does
	// not lock the rows the users subquery reads.
	query := active(lockForUpdate(tx))
	if operator.Role != common.RoleRootUser {
		manageable := tx.Unscoped().Model(&User{}).Select("id").Where("role < ? AND id <> ?", operator.Role, operator.UserId)
		query = query.Where("user_id IN (?)", manageable)
	}
	var subs []UserSubscription
	if err := query.Order("user_id asc, end_time asc, id asc").Find(&subs).Error; err != nil {
		return nil, err
	}
	var matched int64
	if err := active(tx.Model(&UserSubscription{})).Count(&matched).Error; err != nil {
		return nil, err
	}
	for i := range subs {
		if err := resetUserSubscriptionTx(tx, &subs[i], plan, now, advanceResetTime); err != nil {
			return nil, err
		}
	}
	result := buildSubscriptionResetResult(plan, subs, advanceResetTime)
	result.MatchedCount = int(matched)
	result.SkippedCount = max(int(matched)-len(subs), 0)
	return result, nil
}

func AdminResetUserSubscriptionsByPlan(userId int, planId int, advanceResetTime bool) (*SubscriptionResetResult, error) {
	if userId <= 0 || planId <= 0 {
		return nil, errors.New("invalid userId or planId")
	}
	var result *SubscriptionResetResult
	now := GetDBTimestamp()
	err := DB.Transaction(func(tx *gorm.DB) error {
		plan, err := getSubscriptionPlanByIdTx(tx, planId)
		if err != nil {
			return err
		}
		result, err = adminResetUserSubscriptionsByPlanTx(tx, userId, plan, now, advanceResetTime)
		return err
	})
	if err != nil {
		return nil, err
	}
	return result, nil
}

// AdminResetPlanSubscriptions resets the active subscriptions of a plan that
// operator may manage and reports how many it skipped.
func AdminResetPlanSubscriptions(planId int, operator SubscriptionResetOperator, advanceResetTime bool) (*SubscriptionResetResult, error) {
	if planId <= 0 {
		return nil, errors.New("invalid planId")
	}
	var result *SubscriptionResetResult
	now := GetDBTimestamp()
	err := DB.Transaction(func(tx *gorm.DB) error {
		plan, err := getSubscriptionPlanByIdTx(tx, planId)
		if err != nil {
			return err
		}
		result, err = adminResetPlanSubscriptionsTx(tx, plan, operator, now, advanceResetTime)
		return err
	})
	if err != nil {
		return nil, err
	}
	return result, nil
}

type SubscriptionPreConsumeResult struct {
	UserSubscriptionId int
	// QuotaPeriod is the subscription's quota period the reservation was counted in. Refunds and
	// settlements of this request pass it to PostConsumeUserSubscriptionDelta.
	QuotaPeriod      int64
	PreConsumed      int64
	AmountTotal      int64
	AmountUsedBefore int64
	AmountUsedAfter  int64
}

// ExpireDueSubscriptions marks expired subscriptions and handles group downgrade.
// Overuse that settlement recorded past a subscription's total, and that no
// remaining reset period can pay off, is charged to the wallet when the
// subscription expires, as wallet-funded settlement is, and may take the
// balance below zero. That overuse can include reservations of requests still
// running; a refund that later removes them returns the charge (see
// postConsumeUserSubscriptionDeltaTx). A failed lookup rolls the user's expiry
// back so the next run retries it.
func ExpireDueSubscriptions(limit int) (int, error) {
	if limit <= 0 {
		limit = 200
	}
	now := GetDBTimestamp()
	var subs []UserSubscription
	if err := DB.Where("status = ? AND end_time > 0 AND end_time <= ?", "active", now).
		Order("end_time asc, id asc").
		Limit(limit).
		Find(&subs).Error; err != nil {
		return 0, err
	}
	if len(subs) == 0 {
		return 0, nil
	}
	expiredCount := 0
	userIds := make(map[int]struct{}, len(subs))
	for _, sub := range subs {
		if sub.UserId > 0 {
			userIds[sub.UserId] = struct{}{}
		}
	}
	for userId := range userIds {
		cacheGroup := ""
		var expired, overuse int64
		err := DB.Transaction(func(tx *gorm.DB) error {
			// Lock the user row before the subscriptions, as purchases and order completion do:
			// the overuse charge and group change below write it, and taking it while holding a
			// subscription row deadlocks with them.
			var userRow User
			if err := lockForUpdate(tx).Select("id").Where("id = ?", userId).Find(&userRow).Error; err != nil {
				return err
			}
			var due []UserSubscription
			if err := lockForUpdate(tx).
				Where("user_id = ? AND status = ? AND end_time > 0 AND end_time <= ?", userId, "active", now).
				Find(&due).Error; err != nil {
				return err
			}
			if len(due) == 0 {
				return nil
			}
			ids := make([]int, 0, len(due))
			for i := range due {
				sub := &due[i]
				ids = append(ids, sub.Id)
				if sub.AmountTotal <= 0 || sub.AmountUsed <= sub.AmountTotal {
					continue
				}
				// Reset periods that began before the end still pay off overuse.
				plan, err := getSubscriptionPlanByIdTx(tx, sub.PlanId)
				if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
					return err
				}
				if plan != nil {
					if err := maybeResetUserSubscriptionWithPlanTx(tx, sub, plan, now); err != nil {
						return err
					}
				}
				overuse += max(sub.AmountUsed-sub.AmountTotal, 0)
			}
			res := tx.Model(&UserSubscription{}).
				Where("id IN ? AND status = ?", ids, "active").
				Updates(map[string]any{
					"status":     "expired",
					"updated_at": common.GetTimestamp(),
				})
			if res.Error != nil {
				return res.Error
			}
			expired = res.RowsAffected
			if overuse > 0 {
				if err := tx.Model(&User{}).Where("id = ?", userId).
					Update("quota", gorm.Expr("quota - ?", overuse)).Error; err != nil {
					return err
				}
			}

			// If there's an active upgraded subscription, keep current group.
			var activeSub UserSubscription
			activeQuery := tx.Where("user_id = ? AND status = ? AND end_time > ? AND upgrade_group <> ''",
				userId, "active", now).
				Order("end_time desc, id desc").
				Limit(1).
				Find(&activeSub)
			if activeQuery.Error != nil {
				return activeQuery.Error
			}
			if activeQuery.RowsAffected > 0 {
				return nil
			}

			// Find the most recently expired subscription that defines a group transition
			// (an explicit downgrade target or an upgrade snapshot to revert).
			var lastExpired UserSubscription
			expiredQuery := tx.Where("user_id = ? AND status = ? AND (downgrade_group <> '' OR upgrade_group <> '')",
				userId, "expired").
				Order("end_time desc, id desc").
				Limit(1).
				Find(&lastExpired)
			if expiredQuery.Error != nil {
				return expiredQuery.Error
			}
			if expiredQuery.RowsAffected == 0 {
				return nil
			}
			currentGroup, err := getUserGroupByIdTx(tx, userId)
			if err != nil {
				return err
			}
			// An explicit downgrade group takes precedence; otherwise revert to the
			// group held before purchase (legacy behavior, only when the subscription
			// actually elevated the user).
			target := strings.TrimSpace(lastExpired.DowngradeGroup)
			if target == "" {
				upgradeGroup := strings.TrimSpace(lastExpired.UpgradeGroup)
				prevGroup := strings.TrimSpace(lastExpired.PrevUserGroup)
				if upgradeGroup == "" || prevGroup == "" {
					return nil
				}
				if currentGroup != upgradeGroup {
					return nil
				}
				target = prevGroup
			}
			if target == "" || target == currentGroup {
				return nil
			}
			if err := tx.Model(&User{}).Where("id = ?", userId).
				Update("group", target).Error; err != nil {
				return err
			}
			cacheGroup = target
			return nil
		})
		if err != nil {
			return expiredCount, err
		}
		expiredCount += int(expired)
		if overuse > 0 {
			invalidateCommittedUserQuota(userId)
			RecordLog(userId, LogTypeSystem, logger.QuotaMessage("Subscription usage beyond the plan total charged to the wallet on expiry: {{quota}}", nil, map[string]int{
				"quota": int(overuse),
			}))
		}
		if cacheGroup != "" {
			refreshSubscriptionUserGroupCache(userId, common.LogText("subscription expiration"))
		}
	}
	return expiredCount, nil
}

// SubscriptionPreConsumeRecord stores idempotent pre-consume operations per request.
type SubscriptionPreConsumeRecord struct {
	Id                 int    `json:"id"`
	RequestId          string `json:"request_id" gorm:"type:varchar(64);uniqueIndex"`
	UserId             int    `json:"user_id" gorm:"index"`
	UserSubscriptionId int    `json:"user_subscription_id" gorm:"index"`
	PreConsumed        int64  `json:"pre_consumed" gorm:"type:bigint;not null;default:0"`
	// QuotaPeriod is the subscription's quota period when the quota was
	// reserved (UserSubscription.QuotaPeriod).
	QuotaPeriod int64  `json:"quota_period" gorm:"type:bigint;not null;default:0"`
	Status      string `json:"status" gorm:"type:varchar(32);index"` // consumed/refunded
	CreatedAt   int64  `json:"created_at" gorm:"bigint"`
	UpdatedAt   int64  `json:"updated_at" gorm:"bigint;index"`
}

func (r *SubscriptionPreConsumeRecord) BeforeCreate(tx *gorm.DB) error {
	now := common.GetTimestamp()
	r.CreatedAt = now
	r.UpdatedAt = now
	return nil
}

func (r *SubscriptionPreConsumeRecord) BeforeUpdate(tx *gorm.DB) error {
	r.UpdatedAt = common.GetTimestamp()
	return nil
}

func maybeResetUserSubscriptionWithPlanTx(tx *gorm.DB, sub *UserSubscription, plan *SubscriptionPlan, now int64) error {
	if tx == nil || sub == nil || plan == nil {
		return errors.New("invalid reset args")
	}
	if sub.NextResetTime > 0 && sub.NextResetTime > now {
		return nil
	}
	period := NormalizeResetPeriod(plan.QuotaResetPeriod)
	if period == SubscriptionResetNever && sub.NextResetTime == 0 {
		return nil
	}
	baseUnix := sub.LastResetTime
	if baseUnix <= 0 {
		baseUnix = sub.StartTime
	}
	base := time.Unix(baseUnix, 0)
	next := calcNextResetTime(base, plan, sub.EndTime)
	var periods int64
	// Fixed intervals can skip missed resets without iterating once per
	// interval. Calendar boundaries still depend on the local timezone.
	if period == SubscriptionResetCustom && next > 0 && next <= now {
		until := now
		if sub.EndTime > 0 {
			until = min(until, sub.EndTime-1)
		}
		periods = (until - baseUnix) / plan.QuotaResetCustomSeconds
		base = time.Unix(baseUnix+periods*plan.QuotaResetCustomSeconds, 0)
		next = calcNextResetTime(base, plan, sub.EndTime)
	}
	for next > 0 && next <= now {
		periods++
		base = time.Unix(next, 0)
		next = calcNextResetTime(base, plan, sub.EndTime)
	}
	if periods == 0 {
		// Editing a plan can postpone or disable an already scheduled
		// reset. Retire the due entry without granting a new allowance.
		if sub.NextResetTime != next {
			sub.NextResetTime = next
			if next > 0 {
				sub.LastResetTime = base.Unix()
			}
			return tx.Save(sub).Error
		}
		return nil
	}
	sub.startQuotaPeriods(periods)
	sub.LastResetTime = base.Unix()
	sub.NextResetTime = next
	return tx.Save(sub).Error
}

// PreConsumeUserSubscription pre-consumes from any active subscription total quota.
func PreConsumeUserSubscription(requestId string, userId int, modelName string, quotaType int, amount int64) (*SubscriptionPreConsumeResult, error) {
	if userId <= 0 {
		return nil, errors.New("invalid userId")
	}
	if strings.TrimSpace(requestId) == "" {
		return nil, errors.New("requestId is empty")
	}
	if amount <= 0 {
		return nil, errors.New("amount must be > 0")
	}
	now := GetDBTimestamp()

	returnValue := &SubscriptionPreConsumeResult{}

	err := DB.Transaction(func(tx *gorm.DB) error {
		// Serialize reservations for this user before looking up the request.
		// A concurrent retry must see the first commit even if it used the
		// last available quota or changed which subscription would be chosen.
		var subs []UserSubscription
		if err := lockForUpdate(tx).
			Where("user_id = ? AND status = ? AND end_time > ?", userId, "active", now).
			Order("end_time asc, id asc").
			Find(&subs).Error; err != nil {
			return err
		}

		var existing SubscriptionPreConsumeRecord
		query := tx.Where("request_id = ?", requestId).Limit(1).Find(&existing)
		if query.Error != nil {
			return query.Error
		}
		if query.RowsAffected > 0 {
			if existing.UserId != userId || existing.PreConsumed != amount {
				return errors.New("subscription reservation does not match the original request")
			}
			if existing.Status == "refunded" {
				return errors.New("subscription pre-consume already refunded")
			}
			var sub UserSubscription
			if err := tx.Where("id = ?", existing.UserSubscriptionId).First(&sub).Error; err != nil {
				return err
			}
			returnValue.UserSubscriptionId = sub.Id
			returnValue.QuotaPeriod = existing.QuotaPeriod
			returnValue.PreConsumed = existing.PreConsumed
			returnValue.AmountTotal = sub.AmountTotal
			returnValue.AmountUsedBefore = sub.AmountUsed
			returnValue.AmountUsedAfter = sub.AmountUsed
			return nil
		}

		if len(subs) == 0 {
			return errors.New("no active subscription")
		}
		for _, candidate := range subs {
			sub := candidate
			plan, err := getSubscriptionPlanByIdTx(tx, sub.PlanId)
			if err != nil {
				return err
			}
			if err := maybeResetUserSubscriptionWithPlanTx(tx, &sub, plan, now); err != nil {
				return err
			}
			usedBefore := sub.AmountUsed
			if usedBefore > math.MaxInt64-amount {
				continue
			}
			if sub.AmountTotal > 0 {
				remain := sub.AmountTotal - usedBefore
				if remain < amount {
					continue
				}
			}
			record := &SubscriptionPreConsumeRecord{
				RequestId:          requestId,
				UserId:             userId,
				UserSubscriptionId: sub.Id,
				PreConsumed:        amount,
				QuotaPeriod:        sub.QuotaPeriod,
				Status:             "consumed",
			}
			if err := tx.Create(record).Error; err != nil {
				return err
			}
			sub.AmountUsed += amount
			if err := tx.Save(&sub).Error; err != nil {
				return err
			}
			returnValue.UserSubscriptionId = sub.Id
			returnValue.QuotaPeriod = sub.QuotaPeriod
			returnValue.PreConsumed = amount
			returnValue.AmountTotal = sub.AmountTotal
			returnValue.AmountUsedBefore = usedBefore
			returnValue.AmountUsedAfter = sub.AmountUsed
			return nil
		}
		return fmt.Errorf("subscription quota insufficient, need=%d", amount)
	})
	if err != nil {
		return nil, err
	}
	return returnValue, nil
}

// RefundSubscriptionPreConsume is idempotent and refunds pre-consumed subscription quota by requestId.
func RefundSubscriptionPreConsume(requestId string) error {
	if strings.TrimSpace(requestId) == "" {
		return errors.New("requestId is empty")
	}
	var walletDelta int64
	var userId, subscriptionId int
	err := DB.Transaction(func(tx *gorm.DB) error {
		var record SubscriptionPreConsumeRecord
		if err := lockForUpdate(tx).
			Where("request_id = ?", requestId).First(&record).Error; err != nil {
			return err
		}
		if record.Status == "refunded" {
			return nil
		}
		if record.PreConsumed > 0 {
			// A reset since the reservation leaves the subscription unchanged
			// (see postConsumeUserSubscriptionDeltaTx); the record is still
			// marked refunded.
			var err error
			walletDelta, userId, err = postConsumeUserSubscriptionDeltaTx(tx, record.UserSubscriptionId, record.QuotaPeriod, -record.PreConsumed, false)
			if err != nil {
				return err
			}
			subscriptionId = record.UserSubscriptionId
		}
		record.Status = "refunded"
		return tx.Save(&record).Error
	})
	if err != nil {
		return err
	}
	_, err = settleSubscriptionWallet(subscriptionId, userId, walletDelta)
	return err
}

// ResetDueSubscriptions resets subscriptions whose next_reset_time has passed.
func ResetDueSubscriptions(limit int) (int, error) {
	if limit <= 0 {
		limit = 200
	}
	now := GetDBTimestamp()
	var subs []UserSubscription
	if err := DB.Where("next_reset_time > 0 AND next_reset_time <= ? AND status = ?", now, "active").
		Order("next_reset_time asc").
		Limit(limit).
		Find(&subs).Error; err != nil {
		return 0, err
	}
	if len(subs) == 0 {
		return 0, nil
	}
	resetCount := 0
	for _, sub := range subs {
		subCopy := sub
		plan, err := getSubscriptionPlanByIdTx(nil, sub.PlanId)
		if err != nil || plan == nil {
			continue
		}
		err = DB.Transaction(func(tx *gorm.DB) error {
			var locked UserSubscription
			if err := lockForUpdate(tx).
				Where("id = ? AND status = ? AND next_reset_time > 0 AND next_reset_time <= ?", subCopy.Id, "active", now).
				First(&locked).Error; err != nil {
				return nil
			}
			if err := maybeResetUserSubscriptionWithPlanTx(tx, &locked, plan, now); err != nil {
				return err
			}
			resetCount++
			return nil
		})
		if err != nil {
			return resetCount, err
		}
	}
	return resetCount, nil
}

// CleanupSubscriptionPreConsumeRecords removes old idempotency records to keep table small.
func CleanupSubscriptionPreConsumeRecords(olderThanSeconds int64) (int64, error) {
	if olderThanSeconds <= 0 {
		olderThanSeconds = 7 * 24 * 3600
	}
	cutoff := GetDBTimestamp() - olderThanSeconds
	res := DB.Where("updated_at < ?", cutoff).Delete(&SubscriptionPreConsumeRecord{})
	return res.RowsAffected, res.Error
}

type SubscriptionPlanInfo struct {
	PlanId    int
	PlanTitle string
}

func GetSubscriptionPlanInfoByUserSubscriptionId(userSubscriptionId int) (*SubscriptionPlanInfo, error) {
	if userSubscriptionId <= 0 {
		return nil, errors.New("invalid userSubscriptionId")
	}
	cacheKey := fmt.Sprintf("sub:%d", userSubscriptionId)
	if cached, found, err := getSubscriptionPlanInfoCache().Get(cacheKey); err == nil && found {
		return &cached, nil
	}
	var sub UserSubscription
	if err := DB.Where("id = ?", userSubscriptionId).First(&sub).Error; err != nil {
		return nil, err
	}
	plan, err := getSubscriptionPlanByIdTx(nil, sub.PlanId)
	if err != nil {
		return nil, err
	}
	info := &SubscriptionPlanInfo{
		PlanId:    sub.PlanId,
		PlanTitle: plan.Title,
	}
	_ = getSubscriptionPlanInfoCache().SetWithTTL(cacheKey, *info, subscriptionPlanInfoCacheTTL())
	return info, nil
}

// PostConsumeUserSubscriptionDelta settles usage against a subscription and returns the quota it
// charged to the wallet. A positive delta charges usage that was already delivered, so it is never
// refused for lack of subscription quota. On a subscription that allows wallet overflow, or one that
// has already expired, the part beyond the plan total is charged to the wallet, as wallet-funded
// settlement is, and may take the balance below zero. Otherwise it is recorded as overuse: AmountUsed
// goes past AmountTotal, PreConsumeUserSubscription refuses the subscription, a reset carries the
// overuse into the next period, and expiry charges what is left to the wallet. An expired
// subscription also keeps the late charge recorded past AmountTotal as overuse the wallet has paid.
// A negative delta refunds and never takes AmountUsed below zero. On an expired subscription, the
// part of a refund that removes paid overuse (charged at expiry or by a late settlement) goes back to
// the wallet; the returned charge stays zero.
//
// quotaPeriod is the period the request's reservation was counted in (SubscriptionPreConsumeResult).
// A negative delta whose period a reset has since closed changes nothing: the usage it would take
// back was counted in that closed period, and crediting it would add quota to the new one.
func PostConsumeUserSubscriptionDelta(userSubscriptionId int, quotaPeriod int64, delta int64) (int64, error) {
	return updateUserSubscriptionDelta(userSubscriptionId, quotaPeriod, delta, false)
}

// ReserveUserSubscriptionDelta grows a reservation only in its original active period.
// A later refund uses the original period and cannot undo a charge in a newer one.
func ReserveUserSubscriptionDelta(userSubscriptionId int, quotaPeriod, delta int64) error {
	if delta < 0 {
		return errors.New("subscription reservation cannot decrease")
	}
	_, err := updateUserSubscriptionDelta(userSubscriptionId, quotaPeriod, delta, true)
	return err
}

func updateUserSubscriptionDelta(userSubscriptionId int, quotaPeriod int64, delta int64, reserve bool) (int64, error) {
	if userSubscriptionId <= 0 {
		return 0, errors.New("invalid userSubscriptionId")
	}
	if delta == 0 {
		return 0, nil
	}
	var walletDelta int64
	var userId int
	err := DB.Transaction(func(tx *gorm.DB) error {
		var err error
		walletDelta, userId, err = postConsumeUserSubscriptionDeltaTx(tx, userSubscriptionId, quotaPeriod, delta, reserve)
		return err
	})
	if err != nil {
		return 0, err
	}
	return settleSubscriptionWallet(userSubscriptionId, userId, walletDelta)
}

// settleSubscriptionWallet applies to the wallet the change that postConsumeUserSubscriptionDeltaTx
// committed on a subscription and returns the quota it charged. A positive walletDelta charges
// overflow beyond the plan total; a negative one returns paid overuse of an expired subscription
// (charged at expiry or by a late settlement) that a later refund took off the subscription.
//
// The wallet is touched only after the subscription row is committed and unlocked. Purchases lock the
// user row and then insert a subscription; taking the user row while holding a subscription row would
// close a lock cycle with them and with pre-consume, which MySQL breaks by rolling back the settlement.
// walletDelta is part of a delta that callers pass from an int.
//
// If the wallet update fails, the amount goes back on the subscription so the two still agree: past
// AmountTotal, an active subscription records overuse the wallet still owes and an expired one records
// overuse the wallet has paid.
func settleSubscriptionWallet(userSubscriptionId int, userId int, walletDelta int64) (int64, error) {
	if walletDelta == 0 {
		return 0, nil
	}
	var walletErr error
	if walletDelta > 0 {
		walletErr = DecreaseUserQuota(userId, int(walletDelta), false)
		if walletErr == nil {
			return walletDelta, nil
		}
		common.SysError(common.LogText("failed to charge subscription overflow %d to user %d wallet: %s", walletDelta, userId, walletErr.Error()))
	} else {
		walletErr = IncreaseUserQuota(userId, int(-walletDelta), false)
		if walletErr == nil {
			RecordLog(userId, LogTypeSystem, logger.QuotaMessage("Subscription usage charged to the wallet on expiry returned after a refund: {{quota}}", nil, map[string]int{
				"quota": int(-walletDelta),
			}))
			return 0, nil
		}
		common.SysError(common.LogText("failed to return subscription overuse %d to user %d wallet: %s", -walletDelta, userId, walletErr.Error()))
	}
	if err := DB.Transaction(func(tx *gorm.DB) error {
		var sub UserSubscription
		if err := lockForUpdate(tx).Where("id = ?", userSubscriptionId).First(&sub).Error; err != nil {
			return err
		}
		switch {
		case walletDelta > 0 && sub.Status == "expired":
			// The late overflow was recorded as paid overuse but the wallet was not charged. Take it
			// off again so a later refund does not return money that was never paid.
			common.SysError(common.LogText("overflow %d of expired subscription %d was not charged", walletDelta, userSubscriptionId))
			sub.AmountUsed = max(sub.AmountUsed-walletDelta, sub.AmountTotal)
		default:
			// Unpaid overflow, or paid overuse that was not returned, goes back above the plan total.
			sub.AmountUsed += max(walletDelta, -walletDelta)
		}
		return tx.Save(&sub).Error
	}); err != nil {
		return 0, fmt.Errorf("update wallet for subscription: %w; keep amount on subscription: %w", walletErr, err)
	}
	return 0, nil
}

// postConsumeUserSubscriptionDeltaTx applies delta to the subscription and returns the change the
// wallet needs, together with the owner's id. A positive result is the part of delta beyond the plan
// total that the wallet must pay. A negative result is paid overuse of an expired subscription that
// this refund takes off the subscription, which the wallet gets back. With reserve set, a
// positive delta must fit in the remaining quota; otherwise it follows PostConsumeUserSubscriptionDelta,
// including skipping a refund (negative delta) whose quotaPeriod a reset has closed.
// It locks only the subscription row.
func postConsumeUserSubscriptionDeltaTx(tx *gorm.DB, userSubscriptionId int, quotaPeriod int64, delta int64, reserve bool) (int64, int, error) {
	var sub UserSubscription
	if err := lockForUpdate(tx).Where("id = ?", userSubscriptionId).First(&sub).Error; err != nil {
		return 0, 0, err
	}
	if reserve && (sub.Status != "active" || sub.QuotaPeriod != quotaPeriod || sub.EndTime <= getDBTimestamp(tx)) {
		return 0, 0, errors.New("subscription reservation period is no longer active")
	}
	if delta > 0 && sub.AmountUsed > math.MaxInt64-delta {
		return 0, 0, errors.New("subscription usage exceeds the supported range")
	}
	if delta < 0 && !reserve && sub.QuotaPeriod != quotaPeriod && sub.Status != "expired" {
		// A reset since the reservation closed the period it was counted in; crediting it would add
		// quota to the new period. Overuse a reset carried into the new period is not returned
		// either: nothing records the request's share of it. An expired subscription has no period
		// left to use, and its refunds return paid overuse to the wallet below, so they still apply.
		return 0, sub.UserId, nil
	}
	newUsed := max(sub.AmountUsed+delta, 0)
	var walletDelta int64
	if delta > 0 && sub.AmountTotal > 0 && newUsed > sub.AmountTotal {
		if reserve {
			return 0, 0, fmt.Errorf("subscription used exceeds total, used=%d total=%d", newUsed, sub.AmountTotal)
		}
		switch {
		case sub.Status == "expired":
			// An expired subscription has no reset left to pay off overuse, so a late settlement
			// beyond the plan total goes to the wallet. It stays recorded above the total, which on
			// an expired subscription is overuse the wallet has paid, so a later refund returns it.
			walletDelta = newUsed - max(sub.AmountTotal, sub.AmountUsed)
		case sub.AllowWalletOverflow:
			// Only the part of this delta beyond the plan total overflows to the wallet.
			walletDelta = newUsed - max(sub.AmountTotal, sub.AmountUsed)
			newUsed -= walletDelta
		}
	}
	if delta < 0 && sub.Status == "expired" && sub.AmountTotal > 0 && sub.AmountUsed > sub.AmountTotal {
		// The overuse the wallet paid at expiry or in a late settlement still counted this request's
		// reservation or settlement. Return the part of it that this refund takes off the subscription.
		walletDelta = max(newUsed, sub.AmountTotal) - sub.AmountUsed
	}
	sub.AmountUsed = newUsed
	if err := tx.Save(&sub).Error; err != nil {
		return 0, 0, err
	}
	return walletDelta, sub.UserId, nil
}
