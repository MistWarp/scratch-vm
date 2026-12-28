const soup_ = '!#%()*+,-./:;=?@[]^_`{|}~' +
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const soupLength_ = soup_.length;
const codes_ = [];
for (let i = 0; i < soupLength_; i++) {
    codes_.push(soup_.charCodeAt(i));
}
const pick_ = () => codes_[(Math.random() * soupLength_) | 0];
const uid = function () {
    return String.fromCharCode(
        pick_(),
        pick_(),
        pick_(),
        pick_(),
        pick_(),
        pick_(),
        pick_(),
        pick_(),
        pick_(),
        pick_(),
        pick_(),
        pick_(),
        pick_(),
        pick_(),
        pick_(),
        pick_(),
        pick_(),
        pick_(),
        pick_(),
        pick_()
    );
};
module.exports = uid;
